import { Injectable } from '@nestjs/common';
import type { Actor, TerminalPrincipal } from '../auth/principal.js';
import { ScopedDatabase } from '../database/scoped-database.service.js';
import { AuditService } from '../modules/audit/audit.service.js';

/** État en ligne ou hors ligne des bornes, déduit de leur connexion temps réel. */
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
}
