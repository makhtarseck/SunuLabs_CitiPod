import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Case, Prisma } from '#prisma/client.js';
import type { Actor } from '../../auth/principal.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  assertComplete,
  EDITABLE,
  type Form,
  SessionForms,
} from '../forms/session-forms.service.js';
import { requireState, SessionEngine } from '../sessions/session-engine.service.js';
import { parseReference, requiredDocuments } from './case-policy.js';
import { type Receipt, renderReceipt } from './receipt.js';

/** Clé choisie par le client avant le premier envoi, et reprise à chaque nouvel essai. */
export const submitSchema = z.strictObject({ submissionKey: z.uuid() });
export const referenceSchema = z.strictObject({ reference: z.string().min(1).max(40) });

/** Dossier de la session en cours : sauvegarde, reprise, dépôt et récépissé (§4.12). */
@Injectable()
export class SessionCases {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly engine: SessionEngine,
    private readonly forms: SessionForms,
    private readonly audit: AuditService,
  ) {}

  /** Garde un dossier incomplet, que le citoyen reprendra avec sa référence. */
  save(actor: Actor) {
    return this.forms.change(actor, 'operator', async (tx, session, form) => {
      requireState(session, ...EDITABLE);
      await tx.case.update({
        where: { id: form.caseId },
        data: { status: 'AWAITING_DOCUMENTS', savedAt: new Date() },
        select: { id: true },
      });
      await this.trace(tx, actor, form.case, 'case.saved');
      return { data: {} };
    });
  }

  /** Rouvre un dossier sauvegardé dans la session en cours, pour le même service. */
  async resume(actor: Actor, reference: string) {
    await this.engine.run(actor, async (unit) => {
      const { tx } = unit;
      const session = await this.forms.session(tx, actor, 'operator');
      requireState(session, 'CONNECTED', ...EDITABLE, 'DOCUMENT_DELIVERY');
      const { id } = await this.byReference(tx, reference, { serviceId: session.serviceId ?? '' });
      // Exclut la suppression d'un dossier expiré.
      await tx.$queryRaw`SELECT 1 FROM "Case" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const found = await tx.case.findUnique({ where: { id }, include: { session: true } });
      if (!found) throw notFound();
      if (found.status !== 'AWAITING_DOCUMENTS')
        throw new ConflictException('Ce dossier ne peut plus être modifié');
      if (found.session && !found.session.endedAt && found.session.id !== session.id)
        throw new ConflictException('Ce dossier est ouvert dans une autre session');
      await tx.case.update({
        where: { id },
        data: { sessionId: session.id },
        select: { id: true },
      });
      await tx.formInstance.update({
        where: { caseId: id },
        data: {
          sessionId: session.id,
          openedAt: new Date(),
          holder: 'CITIZEN',
          voiceEnabled: false,
          confirmedAt: null,
          revision: { increment: 1 },
        },
        select: { id: true },
      });
      await this.trace(tx, actor, found, 'case.resumed');
      if (session.state !== 'FORM_ACTIVE')
        await this.engine.step(unit, session, 'FORM_ACTIVE', { reason: 'case_resumed' });
    });
    return this.forms.view(actor, 'operator');
  }

  /** Où en est un dossier, pour répondre au citoyen. Ni ses données, ni ses pièces. */
  lookup(actor: Actor, reference: string) {
    const { principal } = actor;
    const serviceIds = principal.kind === 'staff' ? [...principal.serviceIds] : [];
    return this.db.asSystem(async (tx) => {
      const session = await this.forms.session(tx, actor, 'operator');
      requireState(session, 'CONNECTED', ...EDITABLE, 'DOCUMENT_DELIVERY');
      const found = await this.byReference(tx, reference, { serviceId: { in: serviceIds } });
      await this.trace(tx, actor, found, 'case.looked_up');
      const { status, statusNote, externalReference, savedAt, submittedAt, service } = found;
      return {
        reference: found.reference,
        status,
        statusNote,
        externalReference,
        savedAt,
        submittedAt,
        service,
      };
    });
  }

  /**
   * Dépose le dossier, une seule fois : les dépôts passent l'un après l'autre par le verrou de
   * session, et la clé fait répondre la même chose à un envoi répété.
   */
  submit(actor: Actor, submissionKey: string) {
    return this.engine.run(actor, async (unit) => {
      const { tx, now } = unit;
      const current = await this.forms.session(tx, actor, 'operator');
      const known = await tx.case.findUnique({ where: { submissionKey } });
      if (known) {
        if (known.sessionId !== current.id)
          throw new ConflictException('Cette clé a déjà servi pour un autre dossier');
        return summary(known);
      }

      const { session, form } = await this.forms.locked(tx, actor, 'operator');
      requireState(session, 'CITIZEN_CONFIRMATION');
      if (!form.confirmedAt) throw new ConflictException('Le citoyen n’a pas encore confirmé');
      // Le service a pu demander une pièce de plus depuis la vérification.
      assertComplete(form);

      const { service } = form.formVersion.template;
      const status = service.validationRequired ? 'AWAITING_VALIDATION' : 'SUBMITTED';
      const saved = await tx.case.update({
        where: { id: form.caseId },
        data: {
          status,
          submissionKey,
          submittedAt: now,
          receipt: (await this.receiptOf(tx, form, now)) as unknown as Prisma.InputJsonObject,
        },
      });
      await this.trace(tx, actor, saved, 'case.submitted', { from: form.case.status, to: status });
      // La transmission à l'administration (connecteurs) prendra place entre ces deux étapes.
      const sent = await this.engine.step(unit, session, 'SUBMISSION', {
        reason: 'case_submitted',
      });
      await this.engine.step(unit, sent, 'DOCUMENT_DELIVERY', { reason: 'receipt_ready' });
      return summary(saved);
    });
  }

  /** Récépissé du dossier qui vient d'être déposé. */
  async receipt(actor: Actor, as: 'terminal' | 'operator') {
    const found = await this.db.asSystem(async (tx) => {
      const session = await this.forms.session(tx, actor, as);
      return (await this.forms.required(tx, session)).case;
    });
    return receiptFile(found);
  }

  // --- Technique ----------------------------------------------------------

  private async byReference(tx: Transaction, input: string, where: Prisma.CaseWhereInput) {
    const reference = parseReference(input);
    const found =
      reference &&
      (await tx.case.findFirst({
        where: { AND: [where, { reference }] },
        include: { service: { select: { id: true, code: true, name: true } } },
      }));
    // Un brouillon n'a pas encore d'existence pour une autre session.
    if (!found || found.status === 'DRAFT') throw notFound();
    return found;
  }

  private async receiptOf(tx: Transaction, form: Form, now: Date): Promise<Receipt> {
    const { service } = form.formVersion.template;
    const { administration, session } = await tx.case.findUniqueOrThrow({
      where: { id: form.caseId },
      select: {
        administration: { select: { name: true } },
        session: { select: { terminal: { select: { center: true } } } },
      },
    });
    const center = session?.terminal.center;
    const provided = new Set(
      form.case.attachments.filter((item) => item.kind === 'SUPPORTING').map((item) => item.code),
    );
    return {
      reference: form.case.reference,
      submittedAt: now.toISOString(),
      administration: administration.name,
      service: (service.name as { fr: string }).fr,
      center: center ? `${center.name}, ${center.city}` : '',
      documents: requiredDocuments(service)
        .filter((item) => provided.has(item.code))
        .map((item) => item.label.fr),
      feeAmount: service.feeAmount,
    };
  }

  private trace(
    tx: Transaction,
    actor: Actor,
    { id, administrationId }: Pick<Case, 'id' | 'administrationId'>,
    action: string,
    metadata: Record<string, string> = {},
  ) {
    return this.audit.record(tx, actor, {
      action,
      resourceType: 'Case',
      resourceId: id,
      administrationId,
      metadata,
    });
  }
}

const notFound = () => new NotFoundException('Dossier introuvable');

const summary = ({ reference, status, submittedAt }: Case) => ({ reference, status, submittedAt });

export async function receiptFile({ receipt, reference }: Pick<Case, 'receipt' | 'reference'>) {
  if (!receipt) throw new NotFoundException('Ce dossier n’a pas encore été déposé');
  return {
    content: await renderReceipt(receipt as unknown as Receipt),
    contentType: 'application/pdf',
    name: `recepisse-${reference}.pdf`,
  };
}
