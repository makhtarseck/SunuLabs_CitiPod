import { ROLES, type Role } from '@citipod/shared';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import {
  type Actor,
  isPlatformAdmin,
  managementScope,
  type Principal,
} from '../../auth/principal.js';
import { label, notEmpty } from '../../common/fields.js';
import { pageArgs, pageSchema, toPage } from '../../common/pagination.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { generateSecret, KeycloakAdmin } from '../../identity/keycloak-admin.service.js';
import { RealtimeGateway, userRoom } from '../../realtime/realtime.gateway.js';
import { AuditService } from '../audit/audit.service.js';

/** Rôles qu'un agency_admin peut attribuer. Il ne peut ni créer un pair, ni s'élever. */
const AGENCY_MANAGED_ROLES: readonly Role[] = ['operator', 'supervisor'];

const roles = z
  .array(z.enum(ROLES))
  .min(1)
  .refine((list) => new Set(list).size === list.length, 'rôle en double');
const languages = z.array(z.enum(['fr', 'wo', 'en'])).max(3);

export const createStaffSchema = z.strictObject({
  username: z.string().regex(/^[a-z][a-z0-9._-]{2,40}$/),
  email: z.email().max(200),
  firstName: label.max(80),
  lastName: label.max(80),
  roles,
  languages: languages.default(['fr']),
  administrationId: z.uuid().nullable().default(null),
});
export type CreateStaff = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z
  .strictObject({
    displayName: label.optional(),
    languages: languages.optional(),
    roles: roles.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(notEmpty, 'aucune modification');
export type UpdateStaff = z.infer<typeof updateStaffSchema>;

export const listStaffSchema = pageSchema.extend({ administrationId: z.uuid().optional() });
export type ListStaff = z.infer<typeof listStaffSchema>;

const VIEW = {
  id: true,
  displayName: true,
  administrationId: true,
  languages: true,
  isActive: true,
} as const;

/** Comptes du personnel : identité et rôles dans Keycloak, rattachement dans la base. */
@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly db: ScopedDatabase,
    private readonly keycloak: KeycloakAdmin,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async list({ principal }: Actor, query: ListStaff) {
    const rows = await this.db.run(managementScope(principal), (tx) =>
      tx.user.findMany({
        ...pageArgs(query),
        select: VIEW,
        where: { ...(query.administrationId && { administrationId: query.administrationId }) },
      }),
    );
    return toPage(rows, query);
  }

  async get(actor: Actor, id: string) {
    const { keycloakId, ...user } = await this.find(actor, id);
    const [account, currentRoles] = await Promise.all([
      this.keycloak.getStaff(keycloakId),
      this.keycloak.getRoles(keycloakId),
    ]);
    return { ...user, username: account.username, email: account.email, roles: currentRoles };
  }

  /** Le mot de passe provisoire n'est renvoyé qu'ici : ni stocké, ni journalisé. */
  async create(actor: Actor, input: CreateStaff) {
    const { principal } = actor;
    const administrationId = this.resolveAdministration(principal, input);
    this.assertCanAssign(principal, input.roles);

    const temporaryPassword = generateSecret();
    const { username, email, firstName, lastName } = input;
    const keycloakId = await this.keycloak.createStaff(
      { username, email, firstName, lastName },
      temporaryPassword,
    );
    try {
      await this.keycloak.setRoles(keycloakId, input.roles);
      const user = await this.db.run(managementScope(principal), async (tx) => {
        const created = await tx.user.create({
          data: {
            keycloakId,
            administrationId,
            displayName: `${firstName} ${lastName}`,
            languages: input.languages,
          },
          select: VIEW,
        });
        await this.audit.record(tx, actor, {
          action: 'staff.created',
          resourceType: 'User',
          resourceId: created.id,
          administrationId,
          metadata: { roles: input.roles.join(',') },
        });
        return created;
      });
      return { ...user, username, roles: input.roles, temporaryPassword };
    } catch (error) {
      // Sans fiche en base, le compte est déjà refusé ; on ne laisse pas pour autant d'orphelin.
      await this.keycloak
        .deleteStaff(keycloakId)
        .catch(() => this.logger.error('Compte Keycloak orphelin à supprimer'));
      throw error;
    }
  }

  async update(actor: Actor, id: string, input: UpdateStaff) {
    const user = await this.findManageable(actor, id);
    const { roles: newRoles, isActive, ...profile } = input;
    if (newRoles || isActive === false) this.assertNotSelf(actor.principal, id);
    if (newRoles) {
      this.assertCanAssign(actor.principal, newRoles);
      assertAttachment(newRoles, user.administrationId);
    }

    const write = () =>
      this.db.run(managementScope(actor.principal), async (tx) => {
        const updated = await tx.user.update({
          where: { id },
          data: {
            ...(profile.displayName !== undefined && { displayName: profile.displayName }),
            ...(profile.languages !== undefined && { languages: profile.languages }),
            ...(isActive !== undefined && { isActive }),
          },
          select: VIEW,
        });
        await this.audit.record(tx, actor, {
          action: 'staff.updated',
          resourceType: 'User',
          resourceId: id,
          administrationId: user.administrationId,
          metadata: {
            fields: Object.keys(input).join(','),
            ...(newRoles && { roles: newRoles.join(',') }),
            ...(isActive !== undefined && { isActive }),
          },
        });
        return updated;
      });

    // Fermer dans la base d'abord, ouvrir dans la base en dernier : un échec de Keycloak
    // laisse le compte bloqué, jamais ouvert par erreur.
    const closed = isActive === false ? await write() : null;
    if (closed) this.realtime.disconnect(userRoom(id));
    if (isActive !== undefined) await this.keycloak.setStaffEnabled(user.keycloakId, isActive);
    if (newRoles) await this.keycloak.setRoles(user.keycloakId, newRoles);
    const updated = closed ?? (await write());
    // Les rôles sont lus à la connexion : on la force à se rouvrir.
    if (newRoles) this.realtime.disconnect(userRoom(id));
    return updated;
  }

  async resetPassword(actor: Actor, id: string) {
    this.assertNotSelf(actor.principal, id);
    const user = await this.findManageable(actor, id);
    const temporaryPassword = generateSecret();
    await this.keycloak.resetPassword(user.keycloakId, temporaryPassword);
    await this.db.run(managementScope(actor.principal), (tx) =>
      this.audit.record(tx, actor, {
        action: 'staff.password_reset',
        resourceType: 'User',
        resourceId: id,
        administrationId: user.administrationId,
      }),
    );
    this.realtime.disconnect(userRoom(id));
    return { temporaryPassword };
  }

  private async find({ principal }: Actor, id: string) {
    const user = await this.db.run(managementScope(principal), (tx) =>
      tx.user.findUnique({ where: { id }, select: { ...VIEW, keycloakId: true } }),
    );
    if (!user) throw new NotFoundException('Utilisateur introuvable');
    return user;
  }

  /** Un agency_admin ne modifie pas un compte plus puissant que ceux qu'il peut créer. */
  private async findManageable(actor: Actor, id: string) {
    const user = await this.find(actor, id);
    // Un super_admin peut bloquer un compte en urgence même si Keycloak est en panne.
    if (!isPlatformAdmin(actor.principal)) {
      this.assertCanAssign(actor.principal, await this.keycloak.getRoles(user.keycloakId));
    }
    return user;
  }

  private assertCanAssign(principal: Principal, list: readonly Role[]): void {
    if (isPlatformAdmin(principal)) return;
    if (!list.every((role) => AGENCY_MANAGED_ROLES.includes(role))) {
      throw new ForbiddenException('Rôle hors de votre délégation');
    }
  }

  private assertNotSelf(principal: Principal, id: string): void {
    if (principal.kind === 'staff' && principal.userId === id) {
      throw new ForbiddenException('Action impossible sur votre propre compte');
    }
  }

  private resolveAdministration(principal: Principal, input: CreateStaff): string | null {
    if (isPlatformAdmin(principal)) {
      assertAttachment(input.roles, input.administrationId);
      return input.administrationId;
    }
    const own = principal.kind === 'staff' ? principal.administrationId : null;
    if (!own || (input.administrationId && input.administrationId !== own)) {
      throw new ForbiddenException('Administration hors de votre périmètre');
    }
    return own;
  }
}

function assertAttachment(list: readonly Role[], administrationId: string | null): void {
  if (list.includes('agency_admin') && !administrationId) {
    throw new BadRequestException('Un agency_admin doit être rattaché à une administration');
  }
  if (list.includes('super_admin') && administrationId) {
    throw new BadRequestException("Un super_admin n'est rattaché à aucune administration");
  }
}
