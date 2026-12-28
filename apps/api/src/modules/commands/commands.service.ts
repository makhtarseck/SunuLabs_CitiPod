import {
  ACTIVE_COMMAND_STATUSES,
  canMoveCommand,
  type CommandStatus,
  type Operation,
  operationSchema,
  PERIPHERAL_OPERATIONS,
  PERIPHERAL_TYPES,
  WS_EVENTS,
} from '@citipod/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';
import { type DeviceCommand, Prisma } from '#prisma/client.js';
import { type Actor, terminalId } from '../../auth/principal.js';
import { label } from '../../common/fields.js';
import type { StoredFile } from '../../common/files.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import {
  agentRoom,
  RealtimeGateway,
  terminalRoom,
  userRoom,
} from '../../realtime/realtime.gateway.js';
import { AuditService } from '../audit/audit.service.js';
import { assertExpected, Attachments } from '../cases/attachments.service.js';
import { detectType } from '../cases/case-policy.js';
import { SessionCases } from '../cases/session-cases.service.js';
import { EDITABLE, SessionForms } from '../forms/session-forms.service.js';
import { requireState, SessionEngine } from '../sessions/session-engine.service.js';
import { isPresent } from '../sessions/session-policy.js';

/** Le citoyen n'a pas voulu être photographié. */
const CITIZEN_REFUSED = 'CITIZEN_REFUSED';

/** Durée de validité d'une commande, exécution comprise. Le citoyen a autant pour répondre. */
const VALIDITY_MS = 2 * 60_000;
/** Viser, vérifier et recommencer une photo de pièce demande plus de temps. */
const PHOTOGRAPH_MS = 5 * 60_000;

export const createCommandSchema = z
  .strictObject({ peripheralId: z.uuid().optional(), request: operationSchema })
  .refine(
    ({ peripheralId, request }) =>
      (request.operation === 'photograph') === (peripheralId === undefined),
    { path: ['peripheralId'], message: 'périphérique attendu, sauf pour la photo d’une pièce' },
  );
export const consentSchema = z
  .strictObject({
    accepted: z.boolean(),
    /** La borne n'a pas pu ouvrir sa caméra : le citoyen n'a rien refusé. */
    problem: z.literal('CAMERA_UNAVAILABLE').optional(),
  })
  .refine(({ accepted, problem }) => !accepted || !problem, 'accord et panne à la fois');
export type Consent = z.infer<typeof consentSchema>;
export type CreateCommand = z.infer<typeof createCommandSchema>;

export const reportSchema = z.strictObject({
  version: z
    .string()
    .regex(/^[\w.+-]{1,40}$/)
    .optional(),
  peripherals: z
    .array(
      z.strictObject({
        type: z.enum(PERIPHERAL_TYPES),
        label,
        status: z.enum(['READY', 'UNAVAILABLE', 'ERROR']),
      }),
    )
    .max(20)
    .refine((list) => new Set(list.map((item) => item.label)).size === list.length, 'doublon'),
});
export type Report = z.infer<typeof reportSchema>;

export const progressSchema = z.strictObject({
  status: z.enum(['ACCEPTED', 'RUNNING', 'COMPLETED', 'DEVICE_UNAVAILABLE', 'REFUSED', 'FAILED']),
  /** Code technique : jamais de message libre, qui pourrait contenir une donnée personnelle. */
  errorCode: z
    .string()
    .regex(/^[A-Z][A-Z_]{1,39}$/)
    .optional(),
});
export type Progress = z.infer<typeof progressSchema>;

const VIEW = {
  id: true,
  operation: true,
  status: true,
  errorCode: true,
  parameters: true,
  expiresAt: true,
  createdAt: true,
  completedAt: true,
  peripheral: { select: { id: true, type: true, label: true } },
} as const satisfies Prisma.DeviceCommandSelect;

/**
 * Pilotage des périphériques (§4.11). L'opérateur choisit dans une liste fermée d'opérations ; le
 * Device Agent vient chercher ses commandes, une seule fois chacune, et rend compte ici.
 */
@Injectable()
export class CommandsService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly engine: SessionEngine,
    private readonly forms: SessionForms,
    private readonly attachments: Attachments,
    private readonly cases: SessionCases,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // --- Opérateur et borne -------------------------------------------------

  /** Périphériques de la borne avec laquelle l'opérateur est en communication. */
  peripherals(actor: Actor) {
    return this.db.asSystem(async (tx) => {
      const session = await this.forms.session(tx, actor, 'operator');
      const { agentSeenAt, peripherals } = await tx.terminal.findUniqueOrThrow({
        where: { id: session.terminalId },
        select: {
          agentSeenAt: true,
          peripherals: {
            select: { id: true, type: true, label: true, status: true },
            orderBy: { label: 'asc' },
          },
        },
      });
      const agentConnected = isPresent(agentSeenAt, new Date());
      return {
        agentConnected,
        peripherals: peripherals.map((item) => ({
          ...item,
          // Sans agent, le dernier état connu ne vaut plus rien.
          status: agentConnected ? item.status : 'UNAVAILABLE',
          operation: PERIPHERAL_OPERATIONS[item.type] ?? null,
        })),
      };
    });
  }

  /** Dernières commandes de la session, avec leur état. */
  list(actor: Actor, as: 'terminal' | 'operator') {
    return this.db.asSystem(async (tx) => {
      const { id: sessionId } = await this.forms.session(tx, actor, as);
      return tx.deviceCommand.findMany({
        where: { sessionId },
        select: VIEW,
        orderBy: { id: 'desc' },
        take: 20,
      });
    });
  }

  async create(actor: Actor, input: CreateCommand) {
    const command = await this.db
      .asSystem((tx) => this.insert(tx, actor, input))
      .catch((error: unknown) => {
        // L'index unique départage deux commandes simultanées.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw new ConflictException(
            input.peripheralId
              ? 'Ce périphérique exécute déjà une commande'
              : 'Une photo est déjà demandée au citoyen',
          );
        throw error;
      });
    this.announce([command]);
    if (command.status === 'PENDING') this.wake(command);
    return { id: command.id, status: command.status, expiresAt: command.expiresAt };
  }

  private async insert(tx: Transaction, actor: Actor, { peripheralId, request }: CreateCommand) {
    const now = new Date();
    const { operation, parameters } = request;
    const session = await this.forms.session(tx, actor, 'operator');
    requireState(session, ...(operation === 'print' ? (['DOCUMENT_DELIVERY'] as const) : EDITABLE));
    const { principal } = actor;
    const { administrationId, serviceId, operatorId } = session;
    // Une habilitation retirée pendant l'appel ferme aussitôt l'accès aux périphériques.
    if (
      principal.kind !== 'staff' ||
      !administrationId ||
      !serviceId ||
      !operatorId ||
      !principal.serviceIds.includes(serviceId)
    )
      throw new ForbiddenException('Vous n’êtes plus habilité sur ce service');

    if (peripheralId) await this.assertUsable(tx, session.terminalId, peripheralId, operation, now);
    if ('target' in parameters)
      assertExpected(
        await this.forms.required(tx, session),
        parameters.target,
        operation === 'scan' ? 'application/pdf' : 'image/jpeg',
      );

    if ('document' in parameters)
      await this.cases.assertPrintable(
        tx,
        session,
        parameters.document === 'delivered' ? parameters.attachmentId : undefined,
      );

    await this.expire(tx, now, peripheralId ? { peripheralId } : { sessionId: session.id });
    const photographed = operation === 'capture' || operation === 'photograph';
    const command = await tx.deviceCommand.create({
      data: {
        administrationId,
        terminalId: session.terminalId,
        peripheralId: peripheralId ?? null,
        sessionId: session.id,
        operatorId,
        operation,
        parameters,
        status: photographed ? 'AWAITING_CONSENT' : 'PENDING',
        expiresAt: new Date(
          now.getTime() + (operation === 'photograph' ? PHOTOGRAPH_MS : VALIDITY_MS),
        ),
      },
    });
    await this.trace(tx, actor, command, 'command.created');
    return command;
  }

  private async assertUsable(
    tx: Transaction,
    terminalId: string,
    id: string,
    operation: Operation['operation'],
    now: Date,
  ): Promise<void> {
    const peripheral = await tx.peripheral.findFirst({
      where: { id, terminalId },
      include: { terminal: { select: { agentSeenAt: true } } },
    });
    if (!peripheral) throw new NotFoundException('Périphérique introuvable');
    if (PERIPHERAL_OPERATIONS[peripheral.type] !== operation)
      throw new BadRequestException('Ce périphérique ne permet pas cette opération');
    if (!isPresent(peripheral.terminal.agentSeenAt, now))
      throw new ConflictException('Les périphériques de la borne ne répondent pas');
    if (peripheral.status !== 'READY')
      throw new ConflictException('Ce périphérique est indisponible');
  }

  /** Réponse du citoyen, à l'écran de la borne. L'opérateur ne peut pas répondre à sa place. */
  async consent(actor: Actor, id: string, { accepted, problem }: Consent): Promise<void> {
    const errorCode = problem ?? CITIZEN_REFUSED;
    const command = await this.db.asSystem(async (tx) => {
      const { found, awaited } = await this.asked(tx, actor, id);
      // Réponse répétée : la première a déjà été suivie d'effet.
      if (accepted ? found.status === 'PENDING' : found.errorCode === errorCode) return null;
      if (!awaited) throw noLongerAsked();
      const photograph = found.operation === 'photograph';
      if (photograph ? accepted : problem)
        throw new BadRequestException('Réponse sans objet pour cette demande');
      const now = new Date();
      const updated = await tx.deviceCommand.update({
        where: { id },
        data: accepted
          ? { status: 'PENDING', expiresAt: new Date(now.getTime() + VALIDITY_MS) }
          : {
              status: problem ? 'DEVICE_UNAVAILABLE' : 'REFUSED',
              errorCode,
              completedAt: now,
            },
      });
      await this.trace(tx, actor, updated, accepted ? 'command.consented' : 'command.finished');
      return updated;
    });
    if (!command) return;
    this.announce([command]);
    if (accepted) this.wake(command);
  }

  /** Photo d'une pièce, que le citoyen a prise, vérifiée et envoyée lui-même. */
  async photograph(actor: Actor, id: string, content: Buffer): Promise<void> {
    if (detectType(content) !== 'image/jpeg')
      throw new UnsupportedMediaTypeException('Format accepté : JPEG');
    const wanted = await this.db.asSystem(async (tx) => {
      const { found, awaited } = await this.asked(tx, actor, id);
      const { operation, parameters } = parse(found);
      if (operation !== 'photograph') throw new NotFoundException('Commande introuvable');
      // Envoi répété, dont la première réponse s'est perdue.
      if (found.status === 'COMPLETED') return null;
      if (!awaited) throw noLongerAsked();
      await tx.deviceCommand.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() + VALIDITY_MS) },
        select: { id: true },
      });
      return { sessionId: found.sessionId, target: parameters.target };
    });
    if (!wanted) return;
    await this.attachments.put(actor, wanted.target, content, wanted.sessionId);
    const done = await this.db.asSystem(async (tx) => {
      const { status } = await this.locked(tx, actor, id);
      if (status !== 'AWAITING_CONSENT') return null;
      const updated = await tx.deviceCommand.update({
        where: { id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      await this.trace(tx, actor, updated, 'command.finished');
      return updated;
    });
    if (done) this.announce([done]);
  }

  /** Demande faite au citoyen de cette session, et si elle attend encore sa réponse. */
  private async asked(tx: Transaction, actor: Actor, id: string) {
    const found = await this.locked(tx, actor, id);
    const session = await this.forms.session(tx, actor, 'terminal');
    if (found.sessionId !== session.id) throw new NotFoundException('Commande introuvable');
    const awaited =
      found.status === 'AWAITING_CONSENT' &&
      found.expiresAt > new Date() &&
      found.operatorId === session.operatorId;
    return { found, awaited };
  }

  // --- Device Agent -------------------------------------------------------

  /** Périphériques détectés. Ceux qui ne sont plus signalés deviennent indisponibles. */
  report(actor: Actor, { version, peripherals }: Report): Promise<void> {
    const owner = terminalId(actor);
    return this.db.asSystem(async (tx) => {
      if (version)
        await tx.terminal.updateMany({
          where: { id: owner, OR: [{ agentVersion: null }, { agentVersion: { not: version } }] },
          data: { agentVersion: version },
        });
      const known = await tx.peripheral.findMany({ where: { terminalId: owner } });
      const seen = new Map(peripherals.map((item) => [item.label, item]));
      for (const { id, label, type, status } of known) {
        const now = seen.get(label);
        seen.delete(label);
        const next = { type: now?.type ?? type, status: now?.status ?? ('UNAVAILABLE' as const) };
        if (next.type === type && next.status === status) continue;
        await tx.peripheral.update({ where: { id }, data: next, select: { id: true } });
      }
      await tx.peripheral.createMany({
        data: [...seen.values()].map((item) => ({ ...item, terminalId: owner })),
        skipDuplicates: true,
      });
    });
  }

  /**
   * Remet à l'agent ses nouvelles commandes, chacune une seule fois : une commande interceptée ou
   * redemandée ne peut pas être rejouée. Si l'agent s'arrête après, elle expire.
   */
  async claim(actor: Actor) {
    const owner = terminalId(actor);
    const now = new Date();
    const claimed = await this.db.asSystem(async (tx) => {
      // La session a pu être close ou confiée à un autre opérateur depuis l'envoi.
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT c."id" FROM "DeviceCommand" c JOIN "Session" s ON s."id" = c."sessionId"
        WHERE c."terminalId" = ${owner}::uuid AND c."status" = 'PENDING' AND c."expiresAt" > ${now}
          AND s."endedAt" IS NULL AND s."state" <> 'SESSION_CLOSING'
          AND s."operatorId" = c."operatorId"
        FOR UPDATE OF c SKIP LOCKED`;
      const where = { id: { in: rows.map((row) => row.id) } };
      await tx.deviceCommand.updateMany({ where, data: { status: 'RECEIVED' } });
      return tx.deviceCommand.findMany({
        where,
        include: { peripheral: { select: { type: true, label: true } } },
        orderBy: { id: 'asc' },
      });
    });
    this.announce(claimed);
    return claimed.map((command) => ({
      id: command.id,
      terminalId: command.terminalId,
      sessionId: command.sessionId,
      operatorId: command.operatorId,
      peripheral: command.peripheral,
      operation: command.operation,
      parameters: command.parameters,
      expiresAt: command.expiresAt,
      // L'horloge d'une borne peut être fausse : une durée, elle, ne l'est pas.
      validForSeconds: Math.floor((command.expiresAt.getTime() - now.getTime()) / 1_000),
    }));
  }

  /** Avancement signalé par l'agent. Répéter le même est sans effet. */
  async progress(actor: Actor, id: string, { status, errorCode }: Progress): Promise<void> {
    await this.move(actor, id, status, errorCode ?? null, (command) => {
      if (status === 'COMPLETED' && command.operation !== 'print')
        throw new ConflictException('Une acquisition se termine par l’envoi du fichier');
    });
  }

  /** Reçoit le document numérisé ou la photo, et l'ajoute au dossier. */
  async result(actor: Actor, id: string, content: Buffer): Promise<void> {
    const command = await this.db.asSystem(async (tx) => {
      const found = await this.locked(tx, actor, id);
      const { parameters } = parse(found);
      if (!('target' in parameters)) throw new ConflictException('Aucun fichier n’est attendu');
      // Envoi répété, dont la première réponse s'est perdue.
      if (found.status === 'COMPLETED') return null;
      this.assertRunning(found);
      // Le fichier est arrivé à temps : son enregistrement ne doit pas être coupé.
      await tx.deviceCommand.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() + VALIDITY_MS) },
        select: { id: true },
      });
      return { sessionId: found.sessionId, target: parameters.target };
    });
    if (!command) return;
    await this.attachments.put(actor, command.target, content, command.sessionId);
    await this.move(actor, id, 'COMPLETED', null);
  }

  /** Document à imprimer. */
  async document(actor: Actor, id: string): Promise<StoredFile> {
    const wanted = await this.db.asSystem(async (tx) => {
      const found = await this.locked(tx, actor, id);
      const { parameters } = parse(found);
      if (!('document' in parameters)) throw new ConflictException('Rien à imprimer');
      this.assertRunning(found);
      const session = await this.engine.ofTerminal({ tx }, found.terminalId);
      if (session?.id !== found.sessionId) throw new ConflictException('La session a changé');
      return parameters;
    });
    return wanted.document === 'delivered'
      ? this.cases.document(actor, wanted.attachmentId)
      : this.cases.receipt(actor, 'terminal');
  }

  // --- Technique ----------------------------------------------------------

  /** Appelé en continu : une commande sans nouvelles ne bloque pas son périphérique. */
  async expireAll(): Promise<void> {
    this.announce(await this.db.asSystem((tx) => this.expire(tx, new Date(), {})));
  }

  private async expire(
    tx: Transaction,
    now: Date,
    where: Prisma.DeviceCommandWhereInput,
  ): Promise<DeviceCommand[]> {
    const expired = await tx.deviceCommand.updateManyAndReturn({
      where: { ...where, status: { in: ACTIVE_COMMAND_STATUSES }, expiresAt: { lte: now } },
      data: { status: 'EXPIRED', completedAt: now },
    });
    for (const command of expired) await this.trace(tx, null, command, 'command.finished');
    return expired;
  }

  private async move(
    actor: Actor,
    id: string,
    to: CommandStatus,
    errorCode: string | null,
    check: (command: DeviceCommand) => void = () => {},
  ): Promise<void> {
    const after = await this.db.asSystem(async (tx) => {
      const command = await this.locked(tx, actor, id);
      check(command);
      if (command.status === to) return null;
      if (!canMoveCommand(command.status, to))
        throw new ConflictException(`Passage impossible de ${command.status} à ${to}`);
      if (command.expiresAt <= new Date()) throw new ConflictException('Commande expirée');
      const finished = !ACTIVE_COMMAND_STATUSES.includes(to);
      const updated = await tx.deviceCommand.update({
        where: { id },
        data: { status: to, errorCode, ...(finished && { completedAt: new Date() }) },
      });
      if (finished) await this.trace(tx, actor, updated, 'command.finished');
      return updated;
    });
    if (after) this.announce([after]);
  }

  private async locked(tx: Transaction, actor: Actor, id: string): Promise<DeviceCommand> {
    await tx.$queryRaw`SELECT 1 FROM "DeviceCommand" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const command = await tx.deviceCommand.findFirst({
      where: { id, terminalId: terminalId(actor) },
    });
    if (!command) throw new NotFoundException('Commande introuvable');
    return command;
  }

  private assertRunning({ status, expiresAt }: DeviceCommand): void {
    if (status !== 'RUNNING' || expiresAt <= new Date())
      throw new ConflictException('Cette commande n’est pas en cours d’exécution');
  }

  private wake({ terminalId }: DeviceCommand): void {
    this.realtime.emit([agentRoom(terminalId)], WS_EVENTS.COMMAND_AVAILABLE, {});
  }

  private announce(commands: readonly DeviceCommand[]): void {
    for (const { id: commandId, status, terminalId, operatorId } of commands)
      this.realtime.emit(
        [terminalRoom(terminalId), userRoom(operatorId)],
        WS_EVENTS.COMMAND_CHANGED,
        {
          commandId,
          status,
        },
      );
  }

  private trace(tx: Transaction, actor: Actor | null, command: DeviceCommand, action: string) {
    return this.audit.record(tx, actor, {
      action,
      resourceType: 'DeviceCommand',
      resourceId: command.id,
      administrationId: command.administrationId,
      metadata: {
        operation: command.operation,
        status: command.status,
        errorCode: command.errorCode,
        sessionId: command.sessionId,
        peripheralId: command.peripheralId,
      },
    });
  }
}

const noLongerAsked = () => new ConflictException('Cette demande n’attend plus de réponse');

const parse = ({ operation, parameters }: DeviceCommand): Operation =>
  operationSchema.parse({ operation, parameters });
