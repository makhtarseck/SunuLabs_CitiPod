import { canMoveCase, visibleFields } from '@citipod/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '#prisma/client.js';
import { CaseStatus, TransmissionStatus } from '#prisma/enums.js';
import { type Actor, type Principal, scopeOf } from '../../auth/principal.js';
import { pageArgs, pageSchema, toPage } from '../../common/pagination.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  definitionOf,
  describeAttachment,
  type Form,
  valuesOf,
} from '../forms/session-forms.service.js';
import { Attachments } from './attachments.service.js';
import { enqueueTransmission, storeDelivered } from './case-files.js';
import { parseReference, requiredDocuments } from './case-policy.js';
import { receiptFile } from './session-cases.service.js';

export const listCasesSchema = pageSchema.extend({
  serviceId: z.uuid().optional(),
  /** Un ou plusieurs statuts, séparés par des virgules. */
  status: z
    .preprocess(
      (value) => (typeof value === 'string' ? value.split(',') : value),
      z.array(z.enum(CaseStatus)).min(1).max(20),
    )
    .optional(),
  /** `asc`, par défaut : les plus anciens d'abord, dans l'ordre où les traiter. */
  order: z.enum(['asc', 'desc']).optional(),
  reference: z.string().min(1).max(40).optional(),
  /** FAILED : dossiers dont l'envoi demande une intervention. */
  transmission: z.enum(TransmissionStatus).optional(),
});
export type ListCases = z.infer<typeof listCasesSchema>;

export const moveCaseSchema = z
  .strictObject({
    /** DOCUMENT_AVAILABLE n'y est pas : ce statut vient avec le document lui-même. */
    status: z.enum(['SUBMITTED', 'IN_PROGRESS', 'APPROVED', 'REJECTED', 'CLOSED']),
    /** Motif, transmis au citoyen. Obligatoire pour un rejet. */
    note: z.string().trim().min(1).max(500).optional(),
    /** Numéro attribué par l'administration dans son propre système. */
    externalReference: z.string().trim().min(1).max(100).optional(),
  })
  .refine(({ status, note }) => status !== 'REJECTED' || note, {
    path: ['note'],
    message: 'obligatoire pour un rejet',
  });
export type MoveCase = z.infer<typeof moveCaseSchema>;

const SUMMARY = {
  id: true,
  reference: true,
  status: true,
  statusNote: true,
  externalReference: true,
  submittedAt: true,
  updatedAt: true,
  service: { select: { id: true, code: true, name: true } },
  transmission: {
    select: {
      connector: true,
      status: true,
      attempts: true,
      errorCode: true,
      sentAt: true,
      nextAttemptAt: true,
    },
  },
} as const satisfies Prisma.CaseSelect;

/**
 * Dossiers qu'une personne peut consulter, en plus du cloisonnement SQL. Seulement après le dépôt :
 * avant, le citoyen n'a encore rien transmis à l'administration.
 */
function visibleCases(principal: Principal): Prisma.CaseWhereInput {
  if (principal.kind !== 'staff') return { id: { in: [] } };
  const { administrationId, serviceIds, roles } = principal;
  return {
    submittedAt: { not: null },
    OR: [
      ...(administrationId ? [{ administrationId }] : []),
      ...(roles.includes('supervisor') ? [{ serviceId: { in: [...serviceIds] } }] : []),
    ],
  };
}

/** Traitement des dossiers déposés, par l'administration qui les reçoit. */
@Injectable()
export class CasesService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly attachments: Attachments,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  /** Sans donnée du citoyen : la liste ne sert qu'à trouver un dossier. */
  async list({ principal }: Actor, query: ListCases) {
    const { serviceId, status, order, reference, transmission } = query;
    const rows = await this.db.run(scopeOf(principal), (tx) =>
      tx.case.findMany({
        ...pageArgs(query),
        orderBy: { id: order ?? 'asc' },
        select: SUMMARY,
        where: {
          AND: [
            visibleCases(principal),
            {
              ...(serviceId && { serviceId }),
              ...(status && { status: { in: status } }),
              ...(transmission && { transmission: { status: transmission } }),
              ...(reference && { reference: parseReference(reference) ?? '' }),
            },
          ],
        },
      }),
    );
    return toPage(rows, query);
  }

  /** Dossier complet. Chaque consultation laisse une trace. */
  get(actor: Actor, id: string) {
    return this.db.run(scopeOf(actor.principal), async (tx) => {
      const found = await tx.case.findFirst({
        where: { AND: [{ id }, visibleCases(actor.principal)] },
        select: {
          ...SUMMARY,
          service: { select: { ...SUMMARY.service.select, requiredDocuments: true } },
          administrationId: true,
          attachments: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          form: { include: { formVersion: { include: { template: true } }, values: true } },
        },
      });
      if (!found?.form) throw notFound();
      const { form, attachments, administrationId, service, ...summary } = found;
      const { requiredDocuments: _, ...publicService } = service;
      await this.trace(tx, actor, { id, administrationId }, 'case.viewed');
      // Une réponse devenue sans objet n'a pas à être montrée.
      const fields = visibleFields(definitionOf(form as Form), valuesOf(form as Form));
      const shown = new Set(fields.map((field) => field.key));
      return {
        ...summary,
        service: publicService,
        requiredDocuments: requiredDocuments(service),
        form: {
          name: form.formVersion.template.name,
          version: form.formVersion.version,
          confirmedAt: form.confirmedAt,
          definition: form.formVersion.definition,
          values: Object.fromEntries(
            form.values
              .filter((item) => shown.has(item.fieldKey))
              .map((item) => [
                item.fieldKey,
                {
                  value: item.value,
                  source: item.source,
                  validationStatus: item.validationStatus,
                },
              ]),
          ),
        },
        attachments: attachments
          .filter((item) => item.kind !== 'FIELD' || shown.has(item.code))
          .map(describeAttachment),
        history: await this.history(tx, id),
      };
    });
  }

  async attachment(actor: Actor, id: string, attachmentId: string) {
    const found = await this.db.run(scopeOf(actor.principal), async (tx) => {
      const attachment = await tx.attachment.findFirst({
        where: { id: attachmentId, case: { AND: [{ id }, visibleCases(actor.principal)] } },
      });
      if (attachment)
        await this.trace(
          tx,
          actor,
          { id, administrationId: attachment.administrationId },
          'case.document_viewed',
          { kind: attachment.kind, code: attachment.code },
        );
      return attachment;
    });
    if (!found) throw new NotFoundException('Pièce introuvable');
    return this.attachments.load(found);
  }

  async receipt({ principal }: Actor, id: string) {
    const found = await this.db.run(scopeOf(principal), (tx) =>
      tx.case.findFirst({
        where: { AND: [{ id }, visibleCases(principal)] },
        select: { reference: true, receipt: true },
      }),
    );
    if (!found) throw notFound();
    return receiptFile(found);
  }

  /** Fait avancer un dossier. Répéter la même demande est sans effet sur son statut. */
  move(actor: Actor, id: string, { status, note, externalReference }: MoveCase) {
    return this.db.run(scopeOf(actor.principal), async (tx) => {
      const before = await this.locked(tx, actor, id);
      assertManual(before);
      if (before.status !== status && !canMoveCase(before.status, status))
        throw new ConflictException(`Passage impossible de ${before.status} à ${status}`);
      const after = await tx.case.update({
        where: { id },
        data: {
          status,
          // Le motif accompagne un statut : il ne survit pas au suivant.
          ...(note !== undefined
            ? { statusNote: note }
            : before.status !== status && { statusNote: null }),
          ...(externalReference !== undefined && { externalReference }),
        },
        select: SUMMARY,
      });
      if (before.status !== status && status === 'SUBMITTED') await enqueueTransmission(tx, before);
      if (before.status !== status)
        await this.trace(tx, actor, before, 'case.status_changed', {
          from: before.status,
          to: status,
        });
      else await this.trace(tx, actor, before, 'case.updated');
      return after;
    });
  }

  /** Dépose un document délivré, pour une administration sans connecteur. */
  async addDocument(actor: Actor, id: string, code: string, content: Buffer) {
    const { principal } = actor;
    // Contrôle avant l'envoi au stockage, puis de nouveau sous verrou.
    await this.db.run(scopeOf(principal), async (tx) =>
      assertDeliverable(await this.locked(tx, actor, id)),
    );
    const stored = await storeDelivered(this.storage, id, code, content);
    let unused: string | undefined = stored.storageKey;
    try {
      return await this.db.run(scopeOf(principal), async (tx) => {
        const before = await this.locked(tx, actor, id);
        assertDeliverable(before);
        const { administrationId } = before;
        const previous = await tx.attachment.findFirst({
          where: { caseId: id, kind: 'DELIVERED', code },
        });
        if (previous) await tx.attachment.delete({ where: { id: previous.id } });
        await tx.attachment.createMany({ data: [{ ...stored, administrationId }] });
        await this.trace(tx, actor, before, 'case.document_delivered', { code });
        unused = previous?.storageKey;
        return tx.case.update({
          where: { id },
          data: { status: 'DOCUMENT_AVAILABLE' },
          select: SUMMARY,
        });
      });
    } finally {
      const kept = await this.db
        .run(scopeOf(principal), (tx) => tx.attachment.count({ where: { id: stored.id! } }))
        .catch(() => null);
      // En cas de doute, on garde : mieux vaut un fichier en trop qu'un document perdu.
      const removable = kept === null ? undefined : kept === 0 ? stored.storageKey : unused;
      if (removable) await this.storage.remove(removable).catch(() => undefined);
    }
  }

  /** Relance un envoi abandonné, une fois sa cause corrigée. */
  retryTransmission(actor: Actor, id: string): Promise<void> {
    return this.db.run(scopeOf(actor.principal), async (tx) => {
      const { administrationId, transmission } = await this.locked(tx, actor, id);
      if (transmission?.status !== 'FAILED') throw new ConflictException('Aucun envoi en échec');
      await tx.transmission.update({
        where: { id: transmission.id },
        data: {
          status: transmission.sentAt ? 'SENT' : 'PENDING',
          attempts: 0,
          nextAttemptAt: new Date(),
        },
        select: { id: true },
      });
      await this.trace(tx, actor, { id, administrationId }, 'case.transmission_retried');
    });
  }

  /** Dossier verrouillé. Tant qu'un connecteur le suit, l'administration seule le fait avancer. */
  private async locked(tx: Transaction, actor: Actor, id: string) {
    const where = { AND: [{ id }, visibleCases(actor.principal)] };
    if (!(await tx.case.count({ where }))) throw notFound();
    await tx.$queryRaw`SELECT 1 FROM "Case" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return tx.case.findFirstOrThrow({ where, include: { transmission: true } });
  }

  /** Le journal d'audit est aussi l'historique du dossier. */
  private async history(tx: Transaction, id: string) {
    const events = await tx.auditEvent.findMany({
      where: { resourceType: 'Case', resourceId: id },
      select: { action: true, metadata: true, createdAt: true, actorId: true, actorType: true },
      orderBy: { id: 'desc' },
      take: 200,
    });
    const users = await tx.user.findMany({
      where: { id: { in: events.flatMap((event) => event.actorId ?? []) } },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((user) => [user.id, user.displayName]));
    // Un opérateur mutualisé n'est pas nommé : il n'appartient pas à cette administration.
    return events.map(({ actorId, createdAt, ...event }) => ({
      ...event,
      at: createdAt,
      by: (actorId && names.get(actorId)) ?? null,
    }));
  }

  private trace(
    tx: Transaction,
    actor: Actor,
    { id, administrationId }: { id: string; administrationId: string },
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

type Followed = { status: CaseStatus; transmission: { status: TransmissionStatus } | null };

function assertManual({ transmission }: Followed): void {
  if (transmission?.status === 'PENDING' || transmission?.status === 'SENT')
    throw new ConflictException('Ce dossier est suivi par le système de l’administration');
}

function assertDeliverable(found: Followed): void {
  assertManual(found);
  if (found.status !== 'APPROVED' && found.status !== 'DOCUMENT_AVAILABLE')
    throw new ConflictException('Le dossier doit d’abord être approuvé');
}

const notFound = () => new NotFoundException('Dossier introuvable');
