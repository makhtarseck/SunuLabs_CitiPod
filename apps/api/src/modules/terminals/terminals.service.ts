import { PERIPHERAL_TYPES, TERMINAL_STATUSES, WS_EVENTS } from '@citipod/shared';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { type Actor, scopeOf } from '../../auth/principal.js';
import { label, notEmpty, upperCode } from '../../common/fields.js';
import { pageArgs, pageSchema, toPage } from '../../common/pagination.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { KeycloakAdmin } from '../../identity/keycloak-admin.service.js';
import { agentRoom, RealtimeGateway, terminalRoom } from '../../realtime/realtime.gateway.js';
import { AuditService } from '../audit/audit.service.js';

export const createCenterSchema = z.strictObject({ code: upperCode, name: label, city: label });
export type CreateCenter = z.infer<typeof createCenterSchema>;
export const updateCenterSchema = createCenterSchema
  .omit({ code: true })
  .partial()
  .refine(notEmpty, 'aucune modification');
export type UpdateCenter = z.infer<typeof updateCenterSchema>;

export const createTerminalSchema = z.strictObject({ code: upperCode, centerId: z.uuid() });
export type CreateTerminal = z.infer<typeof createTerminalSchema>;
export const maintenanceSchema = z.strictObject({ enabled: z.boolean() });
export const activationSchema = z.strictObject({ isActive: z.boolean() });
export const listTerminalsSchema = pageSchema.extend({
  centerId: z.uuid().optional(),
  status: z.enum(TERMINAL_STATUSES).optional(),
});
export type ListTerminals = z.infer<typeof listTerminalsSchema>;

export const createPeripheralSchema = z.strictObject({
  type: z.enum(PERIPHERAL_TYPES),
  label,
});
export type CreatePeripheral = z.infer<typeof createPeripheralSchema>;

const PERIPHERAL = { id: true, type: true, label: true, status: true } as const;
const CENTER = { id: true, code: true, name: true, city: true } as const;
const TERMINAL = {
  id: true,
  code: true,
  centerId: true,
  isActive: true,
  status: true,
  lastSeenAt: true,
  agentSeenAt: true,
  agentVersion: true,
  peripherals: { select: PERIPHERAL, orderBy: { label: 'asc' } },
} as const;

/**
 * Centres et bornes (§4.15). Partagés entre administrations, ils n'ont pas de politique RLS :
 * leur protection repose sur les rôles exigés par les contrôleurs.
 */
@Injectable()
export class TerminalsService {
  private readonly logger = new Logger(TerminalsService.name);

  constructor(
    private readonly db: ScopedDatabase,
    private readonly keycloak: KeycloakAdmin,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async listCenters({ principal }: Actor, query: z.infer<typeof pageSchema>) {
    const rows = await this.db.run(scopeOf(principal), (tx) =>
      tx.center.findMany({ ...pageArgs(query), select: CENTER }),
    );
    return toPage(rows, query);
  }

  createCenter(actor: Actor, data: CreateCenter) {
    return this.write(actor, async (tx) => {
      const center = await tx.center.create({ data, select: CENTER });
      await this.trace(tx, actor, 'center.created', 'Center', center.id);
      return center;
    });
  }

  updateCenter(actor: Actor, id: string, input: UpdateCenter) {
    return this.write(actor, async (tx) => {
      const data = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.city !== undefined && { city: input.city }),
      };
      const center = await tx.center.update({ where: { id }, data, select: CENTER });
      await this.trace(tx, actor, 'center.updated', 'Center', id);
      return center;
    });
  }

  async list({ principal }: Actor, query: ListTerminals) {
    const { centerId, status } = query;
    const rows = await this.db.run(scopeOf(principal), (tx) =>
      tx.terminal.findMany({
        ...pageArgs(query),
        select: TERMINAL,
        where: { ...(centerId && { centerId }), ...(status && { status }) },
      }),
    );
    return toPage(rows, query);
  }

  async get({ principal }: Actor, id: string) {
    const terminal = await this.db.run(scopeOf(principal), (tx) =>
      tx.terminal.findUnique({ where: { id }, select: TERMINAL }),
    );
    if (!terminal) throw new NotFoundException('Borne introuvable');
    return terminal;
  }

  /** Enregistre une borne. Son secret, à installer dans le Device Agent, n'est renvoyé qu'ici. */
  async create(actor: Actor, { code, centerId }: CreateTerminal) {
    const keycloakClientId = `terminal-${code.toLowerCase()}`;
    const clientSecret = await this.keycloak.createTerminal(keycloakClientId, `Borne ${code}`);
    try {
      const terminal = await this.write(actor, async (tx) => {
        const created = await tx.terminal.create({
          data: { code, centerId, keycloakClientId },
          select: TERMINAL,
        });
        await this.trace(tx, actor, 'terminal.created', 'Terminal', created.id);
        return created;
      });
      return { ...terminal, credentials: { clientId: keycloakClientId, clientSecret } };
    } catch (error) {
      await this.keycloak
        .deleteTerminal(keycloakClientId)
        .catch(() => this.logger.error('Client Keycloak orphelin à supprimer'));
      throw error;
    }
  }

  /** L'ancien secret cesse aussitôt de fonctionner. */
  async rotateSecret(actor: Actor, id: string) {
    const clientId = await this.clientId(actor, id);
    const clientSecret = await this.keycloak.rotateTerminalSecret(clientId);
    await this.write(actor, (tx) =>
      this.trace(tx, actor, 'terminal.secret_rotated', 'Terminal', id),
    );
    this.disconnect(id);
    return { clientId, clientSecret };
  }

  async setActive(actor: Actor, id: string, isActive: boolean) {
    const clientId = await this.clientId(actor, id);
    // Même ordre que pour un compte : on ferme dans la base d'abord, on y ouvre en dernier.
    if (isActive) await this.keycloak.setTerminalEnabled(clientId, true);
    const terminal = await this.write(actor, async (tx) => {
      const updated = await tx.terminal.update({
        where: { id },
        data: { isActive, ...(!isActive && { status: 'OFFLINE' as const }) },
        select: TERMINAL,
      });
      const action = isActive ? 'terminal.activated' : 'terminal.deactivated';
      await this.trace(tx, actor, action, 'Terminal', id);
      return updated;
    });
    if (!isActive) {
      this.disconnect(id);
      await this.keycloak.setTerminalEnabled(clientId, false);
    }
    return terminal;
  }

  /** La borne est prévenue : elle affiche ou retire son écran « hors service ». */
  async setMaintenance(actor: Actor, id: string, enabled: boolean) {
    const terminal = await this.write(actor, async (tx) => {
      // À la sortie, une borne connectée redevient en ligne à son prochain signe de vie.
      await tx.terminal.updateMany({
        where: { id, ...(!enabled && { status: 'MAINTENANCE' as const }) },
        data: { status: enabled ? 'MAINTENANCE' : 'OFFLINE' },
      });
      const terminal = await tx.terminal.findUnique({ where: { id }, select: TERMINAL });
      if (!terminal) throw new NotFoundException('Borne introuvable');
      await this.trace(tx, actor, 'terminal.maintenance', 'Terminal', id, { enabled });
      return terminal;
    });
    this.realtime.emit([terminalRoom(id)], WS_EVENTS.TERMINAL_CHANGED, { inMaintenance: enabled });
    return terminal;
  }

  addPeripheral(actor: Actor, terminalId: string, input: CreatePeripheral) {
    return this.write(actor, async (tx) => {
      const data = { ...input, terminalId };
      const peripheral = await tx.peripheral.create({ data, select: PERIPHERAL });
      await this.trace(tx, actor, 'peripheral.created', 'Peripheral', peripheral.id);
      return peripheral;
    });
  }

  removePeripheral(actor: Actor, terminalId: string, id: string): Promise<void> {
    return this.write(actor, async (tx) => {
      await tx.peripheral.delete({ where: { id, terminalId } });
      await this.trace(tx, actor, 'peripheral.deleted', 'Peripheral', id);
    });
  }

  private disconnect(id: string): void {
    for (const room of [terminalRoom(id), agentRoom(id)]) this.realtime.disconnect(room);
  }

  private write<T>({ principal }: Actor, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.run(scopeOf(principal), work);
  }

  private async clientId({ principal }: Actor, id: string): Promise<string> {
    const terminal = await this.db.run(scopeOf(principal), (tx) =>
      tx.terminal.findUnique({ where: { id }, select: { keycloakClientId: true } }),
    );
    if (!terminal) throw new NotFoundException('Borne introuvable');
    return terminal.keycloakClientId;
  }

  private trace(
    tx: Transaction,
    actor: Actor,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata: Record<string, boolean> = {},
  ): Promise<void> {
    return this.audit.record(tx, actor, { action, resourceType, resourceId, metadata });
  }
}
