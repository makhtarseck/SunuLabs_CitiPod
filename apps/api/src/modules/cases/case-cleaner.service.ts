import { Injectable } from '@nestjs/common';
import type { Prisma } from '#prisma/client.js';
import { PeriodicTask } from '../../common/periodic-task.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { AuditService } from '../audit/audit.service.js';
import { SAVED_CASE_RETENTION_MS, storagePrefix } from './case-policy.js';

/**
 * Supprime les dossiers jamais déposés : ceux d'une session terminée sans sauvegarde, et les
 * sauvegardes expirées. Formulaire, historique de saisie et fichiers partent ensemble.
 */
@Injectable()
export class CaseCleaner extends PeriodicTask {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {
    super(60_000, 60_000);
  }

  async run(): Promise<void> {
    const obsolete: Prisma.CaseWhereInput = {
      submittedAt: null,
      AND: [
        { OR: [{ sessionId: null }, { session: { endedAt: { not: null } } }] },
        {
          OR: [
            { status: 'DRAFT' },
            { savedAt: { lt: new Date(Date.now() - SAVED_CASE_RETENTION_MS) } },
          ],
        },
      ],
    };
    const found = await this.db.asSystem((tx) =>
      tx.case.findMany({
        where: obsolete,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 200,
      }),
    );
    for (const { id } of found)
      await this.db.asSystem(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Case" WHERE "id" = ${id}::uuid FOR UPDATE`;
        // Repris entre-temps par le citoyen : il reste.
        const target = await tx.case.findFirst({ where: { AND: [{ id }, obsolete] } });
        if (!target) return;
        // Les fichiers d'abord : si le stockage est en panne, la base sait encore les retrouver.
        await this.storage.removeAll(storagePrefix(id));
        await tx.case.delete({ where: { id }, select: { id: true } });
        await this.audit.record(tx, null, {
          action: 'case.purged',
          resourceType: 'Case',
          resourceId: id,
          administrationId: target.administrationId,
          metadata: { status: target.status },
        });
      });
  }
}
