import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/principal.js';
import type { Transaction } from '../../database/scoped-database.service.js';

export interface AuditEntry {
  /** Forme « ressource.action », par exemple « authorization.granted ». */
  action: string;
  resourceType: string;
  resourceId?: string;
  administrationId?: string | null;
  /** Identifiants et valeurs techniques seulement, jamais de donnée personnelle. */
  metadata?: Record<string, string | number | boolean | null>;
}

@Injectable()
export class AuditService {
  /**
   * Écrit dans la transaction de l'opération : ni opération sans trace, ni trace sans opération.
   * Sans auteur, l'opération vient du système (délai dépassé, déconnexion).
   */
  async record(tx: Transaction, actor: Actor | null, entry: AuditEntry): Promise<void> {
    const principal = actor?.principal;
    // createMany n'exige pas le droit de relire la ligne, contrairement à create.
    await tx.auditEvent.createMany({
      data: [
        {
          action: entry.action,
          resourceType: entry.resourceType,
          resourceId: entry.resourceId ?? null,
          administrationId: entry.administrationId ?? null,
          metadata: entry.metadata ?? {},
          actorType: principal?.kind ?? 'system',
          actorId: principal
            ? principal.kind === 'staff'
              ? principal.userId
              : principal.terminalId
            : null,
          requestId: actor?.requestId ?? null,
        },
      ],
    });
  }
}
