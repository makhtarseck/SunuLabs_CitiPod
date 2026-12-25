import { canReachCase, visibleFields } from '@citipod/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, Transmission } from '#prisma/client.js';
import { PeriodicTask } from '../../common/periodic-task.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { AuditService } from '../audit/audit.service.js';
import { loadFile, storeDelivered } from '../cases/case-files.js';
import { definitionOf, type Form, valuesOf } from '../forms/session-forms.service.js';
import { type Connector, ConnectorError, type Progress, type Submission } from './connector.js';

export const ACTIVE_CONNECTORS = Symbol('ACTIVE_CONNECTORS');

/** Réservation d'un envoi. Au-delà, un autre worker peut le reprendre : celui-ci s'est arrêté. */
const LEASE_MS = 5 * 60_000;
const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 3_600_000;
/** Environ quatre heures d'essais avant de demander une intervention. */
export const MAX_ATTEMPTS = 10;
const BATCH = 10;

/** Le dossier ne bougera plus, vu de l'administration. */
const FINAL = ['REJECTED', 'DOCUMENT_AVAILABLE', 'CLOSED'] as const;

/**
 * Échanges avec les administrations, dans le worker. La table `Transmission` sert de file : rien ne
 * se perd si Redis ou le worker s'arrête. Les appels se font hors de toute transaction.
 */
@Injectable()
export class Transmissions extends PeriodicTask {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(ACTIVE_CONNECTORS) private readonly connectors: readonly Connector[],
  ) {
    super(2_000, 2_000);
  }

  async run(): Promise<void> {
    for (const row of await this.claim()) await this.process(row);
  }

  /** Réserve les envois à faire. Deux workers n'obtiennent jamais le même. */
  private claim(): Promise<Transmission[]> {
    const now = new Date();
    const lease = new Date(now.getTime() + LEASE_MS);
    return this.db.asSystem(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Transmission"
        WHERE "status" IN ('PENDING', 'SENT') AND "nextAttemptAt" <= ${now}
        ORDER BY "nextAttemptAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
      return tx.transmission.updateManyAndReturn({
        where: { id: { in: rows.map((row) => row.id) } },
        data: { nextAttemptAt: lease },
      });
    });
  }

  private async process(row: Transmission): Promise<void> {
    try {
      const connector = this.connectors.find((item) => item.name === row.connector);
      if (!connector) throw new ConnectorError('UNKNOWN_CONNECTOR', true);
      await (row.status === 'PENDING' ? this.send(row, connector) : this.sync(row, connector));
    } catch (error) {
      await this.fail(row, error);
    }
  }

  private async send(row: Transmission, connector: Connector): Promise<void> {
    const { externalReference } = await connector.submit(await this.submission(row.caseId));
    const now = new Date();
    await this.settle(row, { status: 'SENT', sentAt: now }, connector, async (tx) => {
      await tx.case.update({
        where: { id: row.caseId },
        data: { externalReference },
        select: { id: true },
      });
      await this.trace(tx, row, 'case.transmitted', { connector: row.connector });
    });
  }

  /** Reprend le statut de l'administration, et reçoit les documents qu'elle délivre. */
  private async sync(row: Transmission, connector: Connector): Promise<void> {
    const { externalReference } = await this.db.asSystem((tx) =>
      tx.case.findUniqueOrThrow({
        where: { id: row.caseId },
        select: { externalReference: true },
      }),
    );
    if (!externalReference || !row.sentAt) throw new ConnectorError('MISSING_REFERENCE', true);
    const progress = await connector.track(externalReference, row.sentAt);
    const documents = await this.receive(row, progress);
    try {
      const final = (FINAL as readonly string[]).includes(progress.status);
      await this.settle(row, { status: final ? 'DONE' : 'SENT' }, connector, (tx) =>
        this.apply(tx, row, progress, documents),
      );
    } catch (error) {
      await this.discard(documents);
      throw error;
    }
  }

  private async receive(row: Transmission, { status, documents = [] }: Progress) {
    if (status !== 'DOCUMENT_AVAILABLE') return [];
    if (documents.length === 0) throw new ConnectorError('MISSING_DOCUMENT');
    const stored: Awaited<ReturnType<typeof storeDelivered>>[] = [];
    try {
      for (const { code, read } of documents)
        stored.push(await storeDelivered(this.storage, row.caseId, code, await read()));
    } catch (error) {
      await this.discard(stored);
      throw error;
    }
    return stored;
  }

  private async apply(
    tx: Transaction,
    row: Transmission,
    { status, note }: Progress,
    documents: Awaited<ReturnType<typeof storeDelivered>>[],
  ): Promise<void> {
    const { caseId, administrationId } = row;
    await tx.$queryRaw`SELECT 1 FROM "Case" WHERE "id" = ${caseId}::uuid FOR UPDATE`;
    const before = await tx.case.findUniqueOrThrow({ where: { id: caseId } });
    if (before.status === status) return;
    // L'administration ne peut pas faire revenir un dossier en arrière.
    if (!canReachCase(before.status, status)) throw new ConnectorError('INCOHERENT_STATUS', true);
    await tx.attachment.createMany({
      data: documents.map((item) => ({ ...item, administrationId })),
    });
    await tx.case.update({
      where: { id: caseId },
      data: { status, statusNote: note?.trim().slice(0, 500) || null },
      select: { id: true },
    });
    await this.trace(tx, row, 'case.status_changed', { from: before.status, to: status });
  }

  /** Enregistre un succès, si l'envoi n'a pas été repris par un autre entre-temps. */
  private settle(
    row: Transmission,
    data: Prisma.TransmissionUpdateManyMutationInput,
    { pollMs }: Connector,
    work: (tx: Transaction) => Promise<void>,
  ): Promise<void> {
    return this.db.asSystem(async (tx) => {
      const { count } = await tx.transmission.updateMany({
        where: { id: row.id, nextAttemptAt: row.nextAttemptAt },
        data: {
          ...data,
          attempts: 0,
          errorCode: null,
          nextAttemptAt: new Date(Date.now() + pollMs),
        },
      });
      if (count === 0) throw new LostLease();
      await work(tx);
    });
  }

  private async fail(row: Transmission, error: unknown): Promise<void> {
    if (error instanceof LostLease) return;
    const known = error instanceof ConnectorError ? error : new ConnectorError('UNEXPECTED');
    const attempts = row.attempts + 1;
    const abandoned = known.permanent || attempts >= MAX_ATTEMPTS;
    const delay = Math.min(FIRST_RETRY_MS * 2 ** row.attempts, MAX_RETRY_MS);
    // Le code seulement : le message d'une erreur imprévue pourrait citer le dossier.
    this.logger.warn({ transmission: row.id, code: known.code, attempts }, 'Échange en échec');
    await this.db.asSystem(async (tx) => {
      const { count } = await tx.transmission.updateMany({
        where: { id: row.id, nextAttemptAt: row.nextAttemptAt },
        data: {
          attempts,
          errorCode: known.code,
          nextAttemptAt: new Date(Date.now() + delay),
          ...(abandoned && { status: 'FAILED' }),
        },
      });
      if (count > 0 && abandoned)
        await this.trace(tx, row, 'case.transmission_failed', { code: known.code });
    });
  }

  private async submission(caseId: string): Promise<Submission> {
    const found = await this.db.asSystem((tx) =>
      tx.case.findUniqueOrThrow({
        where: { id: caseId },
        include: {
          service: { select: { code: true } },
          attachments: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          form: { include: { formVersion: true, values: true } },
        },
      }),
    );
    if (!found.form || !found.submittedAt) throw new ConnectorError('INCOMPLETE_CASE', true);
    const form = found.form as unknown as Form;
    const values = valuesOf(form);
    // Une réponse devenue sans objet n'est pas transmise, ni la pièce qui l'accompagnait.
    const shown = new Set(visibleFields(definitionOf(form), values).map((field) => field.key));
    const files = new Set(found.attachments.map((item) => item.id));
    return {
      reference: found.reference,
      submittedAt: found.submittedAt,
      service: found.service.code,
      fields: Object.fromEntries(
        Object.entries(values).filter(
          ([key, value]) => shown.has(key) && value !== null && !files.has(String(value)),
        ),
      ),
      attachments: found.attachments
        .filter(
          (item) => item.kind !== 'DELIVERED' && (item.kind !== 'FIELD' || shown.has(item.code)),
        )
        .map((item) => ({
          kind: item.kind,
          code: item.code,
          contentType: item.contentType,
          read: async () => (await loadFile(this.storage, item)).content,
        })),
    };
  }

  private async discard(documents: { storageKey: string }[]): Promise<void> {
    for (const { storageKey } of documents)
      await this.storage
        .remove(storageKey)
        .catch(() => this.logger.warn('Fichier inutile non supprimé'));
  }

  private trace(
    tx: Transaction,
    { caseId, administrationId }: Transmission,
    action: string,
    metadata: Record<string, string>,
  ) {
    return this.audit.record(tx, null, {
      action,
      resourceType: 'Case',
      resourceId: caseId,
      administrationId,
      metadata,
    });
  }
}

/** La réservation a expiré et un autre a repris l'envoi : ce résultat n'a plus cours. */
class LostLease extends Error {}
