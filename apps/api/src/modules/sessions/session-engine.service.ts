import { canTransition, type SessionState, WS_EVENTS } from '@citipod/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Session } from '#prisma/client.js';
import type { Actor } from '../../auth/principal.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import {
  RealtimeGateway,
  serviceRoom,
  terminalRoom,
  userRoom,
} from '../../realtime/realtime.gateway.js';
import { AuditService } from '../audit/audit.service.js';
import {
  type Candidate,
  DELAYS,
  elapsed,
  isAuthorized,
  isEligible,
  isPresent,
  nextStep,
  speaks,
} from './session-policy.js';
import { newVideoRoom, SessionVideo } from './session-video.service.js';

/** Clé du verrou PostgreSQL qui ordonne les changements de session entre instances de l'API. */
const LOCK = 20261225;

const SERVICE = {
  select: {
    administrationId: true,
    routingMode: true,
    isActive: true,
    administration: { select: { isActive: true } },
  },
} as const;

interface Operator extends Candidate {
  id: string;
  displayName: string;
  busy: boolean;
}

export type Colleague = Operator & { canTakeOver: boolean };

/** Opération en cours : une transaction, un auteur (null pour le système), une heure. */
export interface Unit {
  tx: Transaction;
  actor: Actor | null;
  now: Date;
  changes: { before: Session; after: Session }[];
}

interface StepOptions {
  reason: string;
  pauseOperator?: boolean;
  data?: Partial<
    Pick<Session, 'operatorId' | 'resumeState' | 'priority' | 'queuedAt' | 'language'>
  > &
    Partial<Pick<Session, 'administrationId' | 'serviceId' | 'queueId'>>;
}

export type Transfer = { serviceId: string } | { operatorId: string };

/**
 * Seul endroit qui modifie une session. Les opérations passent l'une après l'autre, et chacune
 * finit par l'affectation des demandes en attente : pas de double affectation possible.
 * Le périmètre SQL est complet, car l'affectation traverse les administrations : l'appelant
 * désigne donc toujours la session à partir de l'identité authentifiée.
 */
@Injectable()
export class SessionEngine {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly video: SessionVideo,
  ) {}

  async run<T>(actor: Actor | null, work: (unit: Unit) => Promise<T>): Promise<T> {
    const changes: Unit['changes'] = [];
    const result = await this.db.asSystem(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK})`;
      return work({ tx, actor, now: new Date(), changes });
    });
    this.publish(changes);
    return result;
  }

  // --- Lecture ------------------------------------------------------------

  ofTerminal({ tx }: Pick<Unit, 'tx'>, terminalId: string): Promise<Session | null> {
    return tx.session.findFirst({ where: { terminalId, endedAt: null } });
  }

  ofOperator({ tx }: Pick<Unit, 'tx'>, operatorId: string): Promise<Session | null> {
    return tx.session.findFirst({
      where: { operatorId, endedAt: null, state: { not: 'SESSION_CLOSING' } },
    });
  }

  ofGuest({ tx }: Pick<Unit, 'tx'>, guestId: string): Promise<Session | null> {
    return tx.session.findFirst({ where: { guestId, endedAt: null } });
  }

  async operators({ tx, now }: Pick<Unit, 'tx' | 'now'>): Promise<Operator[]> {
    const rows = await tx.user.findMany({
      where: {
        isActive: true,
        availableSince: { not: null },
        lastSeenAt: { gte: new Date(now.getTime() - DELAYS.presence) },
        OR: [{ administrationId: null }, { administration: { isActive: true } }],
      },
      select: {
        id: true,
        displayName: true,
        administrationId: true,
        languages: true,
        authorizations: {
          where: { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          select: { serviceId: true },
        },
        sessions: {
          where: { endedAt: null, state: { not: 'SESSION_CLOSING' } },
          select: { id: true },
          take: 1,
        },
        guestSessions: { where: { endedAt: null }, select: { id: true }, take: 1 },
      },
      // Celui qui attend depuis le plus longtemps est servi d'abord.
      orderBy: [{ availableSince: 'asc' }, { id: 'asc' }],
    });
    return rows.map(({ authorizations, sessions, guestSessions, ...user }) => ({
      ...user,
      serviceIds: authorizations.map((item) => item.serviceId),
      busy: sessions.length + guestSessions.length > 0,
    }));
  }

  // --- Changements --------------------------------------------------------

  async start({ tx, actor, now }: Unit, terminalId: string, language: Session['language']) {
    const terminal = await tx.terminal.update({
      where: { id: terminalId },
      data: { lastSeenAt: now },
      select: { status: true },
    });
    if (terminal.status === 'MAINTENANCE') throw new ConflictException('Borne en maintenance');
    if (await tx.session.count({ where: { terminalId, endedAt: null } }))
      throw new ConflictException('Une session est déjà ouverte sur cette borne');
    const session = await tx.session.create({
      data: { terminalId, language, state: 'SERVICE_SELECTION', stateChangedAt: now },
    });
    await this.trace(tx, actor, session, { from: 'IDLE', to: session.state, reason: 'started' });
    return session;
  }

  /** Met en file pour un service, ou pour une assistance générale si `serviceId` est null. */
  async enqueue(
    unit: Unit,
    session: Session,
    serviceId: string | null,
    reason: string,
    data: StepOptions['data'] = {},
  ): Promise<Session> {
    const target = serviceId ? await this.openQueue(unit.tx, serviceId) : null;
    return this.step(unit, session, 'QUEUED', {
      reason,
      data: {
        serviceId,
        administrationId: target?.administrationId ?? null,
        queueId: target?.id ?? null,
        operatorId: null,
        queuedAt: unit.now,
        ...data,
      },
    });
  }

  async transfer(unit: Unit, session: Session, target: Transfer): Promise<Session> {
    const data = { priority: 1 };
    if ('serviceId' in target) {
      if (target.serviceId === session.serviceId)
        throw new ConflictException('La session est déjà dans ce service');
      return this.enqueue(unit, session, target.serviceId, 'transferred', data);
    }
    // L'invité connaît déjà le dossier : il peut prendre la suite.
    const colleague = (await this.colleagues(unit, session)).find(
      ({ id, canTakeOver }) => canTakeOver && id === target.operatorId,
    );
    if (!colleague) throw new ConflictException('Cet opérateur n’est pas disponible');
    const queued = await this.step(unit, session, 'QUEUED', {
      reason: 'transferred',
      data: { ...data, operatorId: null, queuedAt: unit.now },
    });
    return this.assignTo(unit, queued, colleague.id);
  }

  /**
   * Opérateurs habilités et libres (ou déjà invités), que l'on peut inviter. `canTakeOver` : la
   * session peut aussi leur être confiée, selon la règle d'affectation du service.
   */
  async colleagues({ tx, now }: Pick<Unit, 'tx' | 'now'>, session: Session): Promise<Colleague[]> {
    const { serviceId, guestId } = session;
    const service = await this.service(tx, serviceId);
    return (await this.operators({ tx, now }))
      .filter((item) => (!item.busy || item.id === guestId) && isAuthorized(item, serviceId))
      .map((item) => ({ ...item, canTakeOver: isEligible(item, serviceId, service) }));
  }

  cancel(unit: Unit, session: Session, reason: string): Promise<Session> {
    // Une coupure pendant la transmission du dossier n'ouvre pas droit à l'annulation.
    assertTransition(session.resumeState ?? session.state, 'SESSION_CANCELLED');
    return this.step(unit, session, 'SESSION_CANCELLED', { reason });
  }

  /** Reprend là où la session s'était arrêtée, après confirmation d'une personne. */
  async resume(unit: Unit, session: Session, by: 'terminal' | 'operator'): Promise<Session> {
    const interruption = by === 'terminal' ? 'CONNECTION_LOST' : 'OPERATOR_DISCONNECTED';
    let current = session;
    if (current.state === interruption)
      current = await this.step(unit, current, 'SESSION_RECOVERY', { reason: `${by}_returned` });
    if (current.state !== 'SESSION_RECOVERY') throw refused(current.state);
    // Avec un opérateur, lui seul confirme : il voit si c'est toujours le même citoyen.
    if (by === 'terminal' && current.operatorId) return current;
    return this.step(unit, current, current.resumeState ?? 'SERVICE_SELECTION', {
      reason: 'resumed',
    });
  }

  /** Invite un collègue, enregistre son arrivée, ou le retire si `guestId` est null. */
  async setGuest(
    { tx, actor, now, changes }: Unit,
    before: Session,
    reason: 'guest_invited' | 'guest_joined' | 'guest_left' | 'guest_removed' | 'guest_absent',
    guestId: string | null,
    joined = false,
  ): Promise<void> {
    const after = await tx.session.update({
      where: { id: before.id },
      data: {
        revision: { increment: 1 },
        ...(joined
          ? { guestJoinedAt: now }
          : { guestId, guestInvitedAt: guestId && now, guestJoinedAt: null }),
      },
    });
    await this.audit.record(tx, actor, {
      action: `session.${reason}`,
      resourceType: 'Session',
      resourceId: before.id,
      administrationId: before.administrationId,
      metadata: { guestId: guestId ?? before.guestId },
    });
    changes.push({ before, after });
  }

  /** Applique une transition, avec toutes ses conséquences sur la session et l'opérateur. */
  async step(
    { tx, actor, now, changes }: Unit,
    before: Session,
    to: SessionState,
    { reason, pauseOperator = false, data = {} }: StepOptions,
  ): Promise<Session> {
    assertTransition(before.state, to);
    const interrupted = to === 'CONNECTION_LOST' || to === 'OPERATOR_DISCONNECTED';
    const wasInterrupted =
      before.state === 'CONNECTION_LOST' ||
      before.state === 'OPERATOR_DISCONNECTED' ||
      before.state === 'SESSION_RECOVERY';
    // Une demande proposée mais pas encore acceptée retourne simplement en file.
    const proposed = before.state === 'CONNECTING' && interrupted;
    const resumeState =
      interrupted || to === 'SESSION_RECOVERY'
        ? wasInterrupted
          ? before.resumeState
          : proposed
            ? 'QUEUED'
            : before.state
        : null;

    const ended = to === 'SESSION_CLOSING' || to === 'SESSION_CANCELLED' || to === 'IDLE';
    const operatorId =
      data.operatorId !== undefined ? data.operatorId : proposed ? null : before.operatorId;
    const handedOver = operatorId !== before.operatorId;

    const after = await tx.session.update({
      where: { id: before.id },
      data: {
        state: to,
        stateChangedAt: now,
        resumeState,
        revision: { increment: 1 },
        operatorId,
        // Nouvelle salle à chaque changement d'opérateur : un ancien jeton n'ouvre plus rien.
        ...((ended || handedOver) && {
          videoRoom: ended || !operatorId ? null : newVideoRoom(),
          guestId: null,
          guestInvitedAt: null,
          guestJoinedAt: null,
          // Le nouvel opérateur vérifie lui-même l'identité avant de remettre un document.
          deliveredCaseId: null,
        }),
        ...(to === 'CONNECTED' && !before.connectedAt && { connectedAt: now }),
        ...((to === 'IDLE' || to === 'SESSION_CANCELLED') && { endedAt: now }),
        ...data,
      },
    });
    const released =
      before.operatorId !== null && before.state !== 'SESSION_CLOSING' && (handedOver || ended);
    if (released) await this.release(tx, before.operatorId!, pauseOperator ? null : now);
    // La trace va à l'administration qui avait la session, même après un transfert.
    await this.trace(
      tx,
      actor,
      { ...after, administrationId: before.administrationId ?? after.administrationId },
      {
        from: before.state,
        to,
        reason,
      },
    );
    changes.push({ before, after });
    return after;
  }

  /** Affecte les demandes en attente aux opérateurs libres (§4.4). */
  async assign(unit: Unit): Promise<void> {
    const free = (await this.operators(unit)).filter((operator) => !operator.busy);
    if (free.length === 0) return;
    const waiting = await unit.tx.session.findMany({
      where: { state: 'QUEUED', endedAt: null },
      include: { service: SERVICE },
      orderBy: [{ priority: 'desc' }, { queuedAt: 'asc' }, { id: 'asc' }],
    });
    for (const { service, ...session } of waiting) {
      if (service && !isOpen(service)) continue;
      const index = free.findIndex(
        (operator) =>
          isEligible(operator, session.serviceId, service) && speaks(operator, session, unit.now),
      );
      if (index < 0) continue;
      const [operator] = free.splice(index, 1);
      await this.assignTo(unit, session, operator!.id);
      if (free.length === 0) return;
    }
  }

  /** Applique les délais et les déconnexions. Rejouable sans effet : tout se déduit de la base. */
  sweep(): Promise<void> {
    return this.run(null, async (unit) => {
      const { tx, now } = unit;
      const sessions = await tx.session.findMany({
        where: { endedAt: null },
        include: {
          service: SERVICE,
          terminal: { select: { lastSeenAt: true } },
          operator: { select: { lastSeenAt: true } },
        },
      });
      for (const { service, terminal, operator, ...session } of sessions) {
        const step = nextStep(
          {
            ...session,
            terminalSeenAt: terminal.lastSeenAt,
            operatorSeenAt: operator?.lastSeenAt ?? null,
            serviceActive: !service || isOpen(service),
          },
          now,
        );
        if (!step) continue;
        await this.step(unit, session, step.to, {
          reason: step.reason,
          pauseOperator: step.pauseOperator ?? false,
          ...(step.to === 'QUEUED' && {
            data: { operatorId: null, queuedAt: now, priority: 1 },
          }),
        });
      }
      await this.dropAbsentGuests(unit);
      const gone = new Date(now.getTime() - DELAYS.operatorReturn);
      await tx.user.updateMany({
        where: {
          availableSince: { not: null },
          OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: gone } }],
        },
        data: { availableSince: null },
      });
      // Une API arrêtée brutalement n'a pas pu signaler le départ de ses bornes.
      await tx.terminal.updateMany({
        where: { status: 'ONLINE', lastSeenAt: { lt: gone } },
        data: { status: 'OFFLINE' },
      });
      await this.assign(unit);
    });
  }

  /** En service ou en pause. Une demande proposée et pas encore acceptée repart en file. */
  async setAvailability(unit: Unit, operatorId: string, available: boolean): Promise<void> {
    const { tx, now } = unit;
    if (available) {
      await tx.user.update({
        where: { id: operatorId },
        data: { lastSeenAt: now },
        select: { id: true },
      });
      // Se déclarer deux fois en service ne fait pas perdre sa place.
      await tx.user.updateMany({
        where: { id: operatorId, availableSince: null },
        data: { availableSince: now },
      });
      return;
    }
    const session = await this.ofOperator(unit, operatorId);
    if (session?.state === 'CONNECTING')
      await this.step(unit, session, 'QUEUED', {
        reason: 'declined',
        data: { operatorId: null, priority: 1 },
      });
    await tx.user.update({
      where: { id: operatorId },
      data: { availableSince: null },
      select: { id: true },
    });
  }

  // --- Interne ------------------------------------------------------------

  private async dropAbsentGuests(unit: Unit): Promise<void> {
    const hosting = await unit.tx.session.findMany({
      where: { guestId: { not: null }, endedAt: null },
      include: { guest: { select: { lastSeenAt: true } } },
    });
    for (const { guest, ...session } of hosting) {
      const silent =
        !session.guestJoinedAt && elapsed(session.guestInvitedAt, unit.now) > DELAYS.answer;
      if (silent || !isPresent(guest?.lastSeenAt ?? null, unit.now))
        await this.setGuest(unit, session, 'guest_absent', null);
    }
  }

  private assignTo(unit: Unit, session: Session, operatorId: string): Promise<Session> {
    return this.step(unit, session, 'CONNECTING', { reason: 'assigned', data: { operatorId } });
  }

  private async release(tx: Transaction, id: string, availableSince: Date | null): Promise<void> {
    await tx.user.updateMany({
      where: { id, availableSince: { not: null } },
      data: { availableSince },
    });
  }

  private service(tx: Transaction, id: string | null) {
    return id ? tx.service.findUnique({ where: { id }, ...SERVICE }) : Promise.resolve(null);
  }

  private async openQueue(tx: Transaction, serviceId: string) {
    const service = await this.service(tx, serviceId);
    if (!service || !isOpen(service)) throw new NotFoundException('Service introuvable');
    const queue = await tx.queue.findFirst({
      where: { serviceId, isOpen: true },
      select: { id: true, administrationId: true },
      orderBy: { id: 'asc' },
    });
    if (!queue) throw new ConflictException('Ce service ne prend plus de demandes pour le moment');
    return queue;
  }

  private trace(
    tx: Transaction,
    actor: Actor | null,
    session: Session,
    metadata: { from: SessionState; to: SessionState; reason: string },
  ): Promise<void> {
    return this.audit.record(tx, actor, {
      action: 'session.state_changed',
      resourceType: 'Session',
      resourceId: session.id,
      administrationId: session.administrationId,
      metadata,
    });
  }

  /** Après la validation en base : un client prévenu relit toujours un état à jour. */
  private publish(changes: Unit['changes']): void {
    const latest = new Map<
      string,
      { session: Session; rooms: Set<string>; services: Set<string> }
    >();
    for (const { before, after } of changes) {
      void this.video.apply(before, after);
      const entry = latest.get(after.id) ?? {
        session: after,
        rooms: new Set([terminalRoom(after.terminalId)]),
        services: new Set<string>(),
      };
      entry.session = after;
      for (const { operatorId, guestId, serviceId } of [before, after]) {
        if (operatorId) entry.rooms.add(userRoom(operatorId));
        if (guestId) entry.rooms.add(userRoom(guestId));
        if (serviceId) entry.services.add(serviceId);
      }
      latest.set(after.id, entry);
    }
    const services = new Set<string>();
    for (const { session, rooms, services: touched } of latest.values()) {
      const { id: sessionId, state, revision } = session;
      this.realtime.emit([...rooms], WS_EVENTS.SESSION_CHANGED, { sessionId, state, revision });
      touched.forEach((id) => services.add(id));
    }
    for (const serviceId of services)
      this.realtime.emit([serviceRoom(serviceId)], WS_EVENTS.QUEUE_CHANGED, { serviceId });
  }
}

const isOpen = (service: { isActive: boolean; administration: { isActive: boolean } }) =>
  service.isActive && service.administration.isActive;

const refused = (state: SessionState) =>
  new ConflictException(`Action impossible dans l’état ${state}`);

/** Une transition permise à une personne ne l'est pas forcément à une autre. */
export function requireState(session: Session, ...allowed: SessionState[]): void {
  if (!allowed.includes(session.state)) throw refused(session.state);
}

function assertTransition(from: SessionState, to: SessionState): void {
  if (!canTransition(from, to)) throw refused(from);
}
