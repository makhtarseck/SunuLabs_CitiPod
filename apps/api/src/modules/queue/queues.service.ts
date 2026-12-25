import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { type Actor, managementScope, scopeOf } from '../../auth/principal.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { SessionEngine } from '../sessions/session-engine.service.js';
import { isEligible } from '../sessions/session-policy.js';

export const updateQueueSchema = z.strictObject({ isOpen: z.boolean() });

const QUEUE = {
  id: true,
  name: true,
  isOpen: true,
  administrationId: true,
  serviceId: true,
} as const;

@Injectable()
export class QueuesService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
    private readonly engine: SessionEngine,
  ) {}

  /** État des files : demandes en attente et opérateurs en service. */
  async overview({ principal }: Actor) {
    const own = principal.kind === 'staff' ? principal.administrationId : null;
    const serviceIds = principal.kind === 'staff' ? [...principal.serviceIds] : [];
    const scope = scopeOf(principal);
    const queues = await this.db.run(scope, (tx) =>
      tx.queue.findMany({
        where:
          scope.kind === 'platform'
            ? {}
            : {
                OR: [
                  { serviceId: { in: serviceIds } },
                  ...(own ? [{ administrationId: own }] : []),
                ],
              },
        select: {
          ...QUEUE,
          service: { select: { name: true, routingMode: true, administrationId: true } },
          sessions: { where: { state: 'QUEUED', endedAt: null }, select: { queuedAt: true } },
        },
        orderBy: { id: 'asc' },
      }),
    );
    // Les opérateurs mutualisés n'appartiennent à aucune administration : lecture système,
    // dont seuls des nombres sortent.
    const operators = await this.db.asSystem((tx) =>
      this.engine.operators({ tx, now: new Date() }),
    );
    return queues.map(({ service, sessions, ...queue }) => {
      const eligible = operators.filter((item) => isEligible(item, queue.serviceId, service));
      const oldest = Math.min(...sessions.map((item) => item.queuedAt?.getTime() ?? Infinity));
      return {
        ...queue,
        serviceName: service.name,
        routingMode: service.routingMode,
        waiting: sessions.length,
        oldestQueuedAt: Number.isFinite(oldest) ? new Date(oldest) : null,
        operatorsOnDuty: eligible.length,
        operatorsFree: eligible.filter((item) => !item.busy).length,
      };
    });
  }

  /** Une file fermée refuse les nouvelles demandes ; celles déjà en attente sont servies. */
  update(actor: Actor, id: string, { isOpen }: z.infer<typeof updateQueueSchema>) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const { count } = await tx.queue.updateMany({ where: { id }, data: { isOpen } });
      if (count === 0) throw new NotFoundException('File introuvable');
      const queue = await tx.queue.findUniqueOrThrow({ where: { id }, select: QUEUE });
      await this.audit.record(tx, actor, {
        action: isOpen ? 'queue.opened' : 'queue.closed',
        resourceType: 'Queue',
        resourceId: id,
        administrationId: queue.administrationId,
      });
      return queue;
    });
  }
}
