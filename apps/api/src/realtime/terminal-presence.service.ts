import { Injectable } from '@nestjs/common';
import type { Actor, Principal, TerminalPrincipal } from '../auth/principal.js';
import { ScopedDatabase } from '../database/scoped-database.service.js';
import { AuditService } from '../modules/audit/audit.service.js';

/** Présence des bornes et du personnel, déduite de leur connexion temps réel. */
@Injectable()
export class TerminalPresence {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
  ) {}

  async set(principal: TerminalPrincipal, status: 'ONLINE' | 'OFFLINE'): Promise<void> {
    const actor: Actor = { principal, requestId: null };
    await this.db.run({ kind: 'terminal', terminalId: principal.terminalId }, async (tx) => {
      // Une borne en maintenance le reste, qu'elle soit connectée ou non.
      const { count } = await tx.terminal.updateMany({
        where: { id: principal.terminalId, status: { notIn: [status, 'MAINTENANCE'] } },
        data: { status },
      });
      await tx.terminal.update({
        where: { id: principal.terminalId },
        data: { lastSeenAt: new Date() },
        select: { id: true },
      });
      if (count === 0) return;
      await this.audit.record(tx, actor, {
        action: status === 'ONLINE' ? 'terminal.connected' : 'terminal.disconnected',
        resourceType: 'Terminal',
        resourceId: principal.terminalId,
      });
    });
  }

  /** Signe de vie des connexions ouvertes. La base permet de survivre à un arrêt brutal de l'API. */
  async beat(principals: readonly Principal[]): Promise<void> {
    const users = principals.flatMap((item) => (item.kind === 'staff' ? [item.userId] : []));
    const terminals = principals.flatMap((item) =>
      item.kind === 'terminal' ? [item.terminalId] : [],
    );
    const agents = principals.flatMap((item) => (item.kind === 'agent' ? [item.terminalId] : []));
    if (users.length + terminals.length + agents.length === 0) return;
    const now = new Date();
    const data = { lastSeenAt: now };
    await this.db.asSystem(async (tx) => {
      if (users.length) await tx.user.updateMany({ where: { id: { in: users } }, data });
      if (terminals.length) {
        await tx.terminal.updateMany({ where: { id: { in: terminals } }, data });
        // Connectée mais notée hors ligne : elle sort de maintenance, ou la base avait été coupée.
        await tx.terminal.updateMany({
          where: { id: { in: terminals }, isActive: true, status: 'OFFLINE' },
          data: { status: 'ONLINE' },
        });
      }
      if (agents.length)
        await tx.terminal.updateMany({
          where: { id: { in: agents } },
          data: { agentSeenAt: now },
        });
    });
  }
}
