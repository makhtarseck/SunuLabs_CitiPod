import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { type Actor, isPlatformAdmin, type StaffPrincipal } from '../../auth/principal.js';
import type { AccessScope } from '../../database/access-scope.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';

export const grantSchema = z.strictObject({
  userId: z.uuid(),
  serviceId: z.uuid(),
  expiresAt: z.iso
    .datetime({ offset: true })
    .refine((value) => new Date(value) > new Date(), 'date passée')
    .optional(),
});
export type GrantInput = z.infer<typeof grantSchema>;

const VIEW = {
  id: true,
  userId: true,
  serviceId: true,
  administrationId: true,
  expiresAt: true,
} as const;

/** Habilitations des opérateurs sur les services (§10). */
@Injectable()
export class AuthorizationsService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
  ) {}

  list({ principal }: Actor) {
    return this.db.run(this.managedScope(principal as StaffPrincipal), (tx) =>
      tx.operatorAuthorization.findMany({ select: VIEW, orderBy: { id: 'asc' }, take: 500 }),
    );
  }

  grant(actor: Actor, { userId, serviceId, expiresAt }: GrantInput) {
    return this.db.run(this.managedScope(actor.principal as StaffPrincipal), async (tx) => {
      // Hors périmètre, ces lignes sont invisibles : la réponse ne révèle pas leur existence.
      const [user, service] = await Promise.all([
        tx.user.findUnique({ where: { id: userId }, select: { id: true } }),
        tx.service.findUnique({ where: { id: serviceId }, select: { administrationId: true } }),
      ]);
      if (!user || !service) throw new NotFoundException('Utilisateur ou service introuvable');
      const existing = await tx.operatorAuthorization.findUnique({
        where: { userId_serviceId: { userId, serviceId } },
        select: { id: true },
      });
      if (existing) throw new ConflictException('Habilitation déjà accordée');

      const { administrationId } = service;
      const created = await tx.operatorAuthorization.create({
        data: { userId, serviceId, administrationId, expiresAt: expiresAt ?? null },
        select: VIEW,
      });
      await this.audit.record(tx, actor, {
        action: 'authorization.granted',
        resourceType: 'OperatorAuthorization',
        resourceId: created.id,
        administrationId,
        metadata: { userId, serviceId },
      });
      return created;
    });
  }

  revoke(actor: Actor, id: string): Promise<void> {
    return this.db.run(this.managedScope(actor.principal as StaffPrincipal), async (tx) => {
      const found = await tx.operatorAuthorization.findUnique({ where: { id }, select: VIEW });
      if (!found) throw new NotFoundException('Habilitation introuvable');
      await tx.operatorAuthorization.delete({ where: { id } });
      await this.audit.record(tx, actor, {
        action: 'authorization.revoked',
        resourceType: 'OperatorAuthorization',
        resourceId: id,
        administrationId: found.administrationId,
        metadata: { userId: found.userId, serviceId: found.serviceId },
      });
    });
  }

  /** Un agency_admin gère sa seule administration, même s'il est habilité ailleurs. */
  private managedScope(principal: StaffPrincipal): AccessScope {
    if (isPlatformAdmin(principal)) return { kind: 'platform' };
    const own = principal.administrationId;
    return { kind: 'administrations', administrationIds: own ? [own] : [] };
  }
}
