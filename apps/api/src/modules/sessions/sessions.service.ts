import { canTransition } from '@citipod/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, Session } from '#prisma/client.js';
import { SessionState } from '#prisma/enums.js';
import { type Actor, type Principal, scopeOf, staffId, terminalId } from '../../auth/principal.js';
import { pageArgs, pageSchema, toPage } from '../../common/pagination.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { requireState, SessionEngine, type Transfer, type Unit } from './session-engine.service.js';
import { DEFAULT_DURATION_SECONDS, estimateWait, isEligible } from './session-policy.js';

const language = z.enum(['fr', 'wo', 'en']);
export const startSchema = z.strictObject({ language: language.default('fr') });
export const enqueueSchema = z.strictObject({
  /** Null : assistance générale, sans service choisi. */
  serviceId: z.uuid().nullable(),
  language: language.optional(),
});
export type Enqueue = z.infer<typeof enqueueSchema>;
export const availabilitySchema = z.strictObject({ available: z.boolean() });
/** Vers un autre service (sa file), ou directement vers un collègue libre du même service. */
export const transferSchema = z.union([
  z.strictObject({ serviceId: z.uuid() }),
  z.strictObject({ operatorId: z.uuid() }),
]);
export const inviteSchema = z.strictObject({ operatorId: z.uuid() });
export const listSessionsSchema = pageSchema.extend({
  serviceId: z.uuid().optional(),
  state: z.enum(SessionState).optional(),
});
export type ListSessions = z.infer<typeof listSessionsSchema>;

/** Aucune donnée du citoyen : une session ne contient que son parcours. */
const VIEW = {
  id: true,
  state: true,
  resumeState: true,
  revision: true,
  language: true,
  priority: true,
  createdAt: true,
  stateChangedAt: true,
  queuedAt: true,
  connectedAt: true,
  service: {
    select: {
      id: true,
      code: true,
      name: true,
      administration: { select: { id: true, name: true } },
    },
  },
  operator: { select: { id: true, displayName: true } },
  guest: { select: { id: true, displayName: true } },
  guestJoinedAt: true,
  terminal: { select: { id: true, code: true, center: { select: { name: true, city: true } } } },
} as const satisfies Prisma.SessionSelect;

/** Sessions qu'un membre du personnel peut voir, en plus du cloisonnement SQL. */
export function visibleSessions(principal: Principal): Prisma.SessionWhereInput {
  if (principal.kind !== 'staff') return { terminalId: principal.terminalId };
  if (principal.roles.includes('super_admin')) return {};
  const own = principal.administrationId;
  const manages = principal.roles.some((role) => role === 'agency_admin' || role === 'supervisor');
  const assists = principal.roles.some((role) => role === 'operator' || role === 'supervisor');
  return {
    OR: [
      { operatorId: principal.userId },
      { guestId: principal.userId },
      ...(manages && own ? [{ administrationId: own }] : []),
      ...(assists ? [{ serviceId: { in: [...principal.serviceIds] } }] : []),
    ],
  };
}

@Injectable()
export class SessionsService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly engine: SessionEngine,
  ) {}

  // --- Borne --------------------------------------------------------------

  start(actor: Actor, input: z.infer<typeof startSchema>) {
    return this.engine.run(actor, async (unit) => {
      const session = await this.engine.start(unit, terminalId(actor), input.language);
      return this.describe(unit, session.id);
    });
  }

  async currentOfTerminal(actor: Actor) {
    const id = terminalId(actor);
    const { status } = await this.db.asSystem((tx) =>
      tx.terminal.findUniqueOrThrow({ where: { id }, select: { status: true } }),
    );
    return { ...(await this.current({ terminalId: id })), inMaintenance: status === 'MAINTENANCE' };
  }

  enqueue(actor: Actor, { serviceId, language }: Enqueue) {
    return this.onTerminal(actor, (unit, session) => {
      requireState(session, 'SERVICE_SELECTION');
      return this.engine.enqueue(unit, session, serviceId, 'requested', {
        ...(language && { language }),
      });
    });
  }

  /** Retour au choix du service. */
  leaveQueue(actor: Actor) {
    return this.onTerminal(actor, (unit, session) => {
      requireState(session, 'QUEUED', 'SERVICE_UNAVAILABLE');
      return this.engine.step(unit, session, 'SERVICE_SELECTION', {
        reason: 'left_queue',
        data: { serviceId: null, administrationId: null, queueId: null, queuedAt: null },
      });
    });
  }

  resumeOnTerminal(actor: Actor) {
    return this.onTerminal(actor, (unit, session) => this.engine.resume(unit, session, 'terminal'));
  }

  cancel(actor: Actor) {
    return this.onTerminal(actor, (unit, session) =>
      this.engine.cancel(unit, session, 'citizen_cancelled'),
    );
  }

  /** Avant la transmission, le citoyen annule ; après, il clôt et rien n'est perdu. */
  closeOnTerminal(actor: Actor) {
    return this.onTerminal(actor, (unit, session) => {
      // Une coupure ne doit pas retenir devant l'écran quelqu'un qui a fini.
      requireState(
        { ...session, state: session.resumeState ?? session.state },
        'DOCUMENT_DELIVERY',
      );
      return this.engine.step(unit, session, 'SESSION_CLOSING', { reason: 'closed_by_citizen' });
    });
  }

  /** La borne a effacé ses données temporaires : elle redevient libre. */
  cleaned(actor: Actor) {
    return this.onTerminal(actor, (unit, session) =>
      this.engine.step(unit, session, 'IDLE', { reason: 'cleaned' }),
    );
  }

  // --- Opérateur ----------------------------------------------------------

  async operatorStatus(actor: Actor) {
    const id = staffId(actor);
    const [user, { session }, { session: invitation }] = await Promise.all([
      this.db.asSystem((tx) =>
        tx.user.findUniqueOrThrow({ where: { id }, select: { availableSince: true } }),
      ),
      this.current({ operatorId: id, state: { not: 'SESSION_CLOSING' } }),
      this.current({ guestId: id }),
    ]);
    // `invitation` : session d'un collègue, rejointe si guestJoinedAt est renseigné.
    return { available: user.availableSince !== null, session, invitation };
  }

  async setAvailability(actor: Actor, available: boolean) {
    await this.engine.run(actor, async (unit) => {
      await this.engine.setAvailability(unit, staffId(actor), available);
      await this.engine.assign(unit);
    });
    return this.operatorStatus(actor);
  }

  accept(actor: Actor) {
    return this.onOperator(actor, (unit, session) => {
      requireState(session, 'CONNECTING');
      return this.engine.step(unit, session, 'CONNECTED', { reason: 'accepted' });
    });
  }

  resumeOnOperator(actor: Actor) {
    return this.onOperator(actor, (unit, session) => this.engine.resume(unit, session, 'operator'));
  }

  async transferOwn(actor: Actor, target: Transfer): Promise<void> {
    await this.onOperator(actor, (unit, session) => this.engine.transfer(unit, session, target));
  }

  async closeOwn(actor: Actor): Promise<void> {
    await this.onOperator(actor, (unit, session) =>
      this.engine.step(unit, session, 'SESSION_CLOSING', { reason: 'closed' }),
    );
  }

  async colleagues(actor: Actor) {
    const id = staffId(actor);
    const found = await this.db.asSystem(async (tx) => {
      const session = await tx.session.findFirst({
        where: { operatorId: id, endedAt: null, state: { not: 'SESSION_CLOSING' } },
      });
      if (!session) throw noSession();
      return this.engine.colleagues({ tx, now: new Date() }, session);
    });
    return found.map(({ id, displayName, languages, canTakeOver }) => ({
      id,
      displayName,
      languages,
      canTakeOver,
    }));
  }

  // --- Supervision --------------------------------------------------------

  async list({ principal }: Actor, query: ListSessions) {
    const { serviceId, state } = query;
    const rows = await this.db.run(scopeOf(principal), (tx) =>
      tx.session.findMany({
        ...pageArgs(query),
        select: VIEW,
        where: {
          AND: [
            visibleSessions(principal),
            { endedAt: null, ...(serviceId && { serviceId }), ...(state && { state }) },
          ],
        },
      }),
    );
    return toPage(rows, query);
  }

  transfer(actor: Actor, id: string, target: Transfer) {
    return this.supervise(actor, id, (unit, session) =>
      this.engine.transfer(unit, session, target),
    );
  }

  /** Clôt un accompagnement, ou annule une demande qui n'a pas encore d'opérateur. */
  close(actor: Actor, id: string) {
    return this.supervise(actor, id, (unit, session) =>
      canTransition(session.state, 'SESSION_CLOSING')
        ? this.engine.step(unit, session, 'SESSION_CLOSING', { reason: 'closed_by_supervision' })
        : this.engine.cancel(unit, session, 'cancelled_by_supervision'),
    );
  }

  // --- Technique ----------------------------------------------------------

  private onTerminal(actor: Actor, work: (unit: Unit, session: Session) => Promise<Session>) {
    return this.change(actor, (unit) => this.engine.ofTerminal(unit, terminalId(actor)), work);
  }

  private onOperator(actor: Actor, work: (unit: Unit, session: Session) => Promise<Session>) {
    return this.change(actor, (unit) => this.engine.ofOperator(unit, staffId(actor)), work);
  }

  private async supervise(
    actor: Actor,
    id: string,
    work: (unit: Unit, session: Session) => Promise<Session>,
  ) {
    // Le droit de voir la session se vérifie dans le périmètre SQL de la personne.
    const visible = await this.db.run(scopeOf(actor.principal), (tx) =>
      tx.session.count({ where: { AND: [{ id }, visibleSessions(actor.principal)] } }),
    );
    if (!visible) throw noSession();
    return this.change(
      actor,
      ({ tx }) => tx.session.findFirst({ where: { id, endedAt: null } }),
      work,
    );
  }

  private change(
    actor: Actor,
    find: (unit: Unit) => Promise<Session | null>,
    work: (unit: Unit, session: Session) => Promise<Session>,
  ) {
    return this.engine.run(actor, async (unit) => {
      const session = await find(unit);
      if (!session) throw noSession();
      await work(unit, session);
      await this.engine.assign(unit);
      return this.describe(unit, session.id);
    });
  }

  private current(where: Prisma.SessionWhereInput) {
    return this.db.asSystem(async (tx) => {
      const found = await tx.session.findFirst({
        where: { ...where, endedAt: null },
        select: { id: true },
      });
      return { session: found && (await this.describe({ tx, now: new Date() }, found.id)) };
    });
  }

  private async describe(unit: Pick<Unit, 'tx' | 'now'>, id: string) {
    const session = await unit.tx.session.findUniqueOrThrow({ where: { id }, select: VIEW });
    return {
      ...session,
      waiting: session.state === 'QUEUED' ? await this.waiting(unit, id) : null,
    };
  }

  /** Place dans la file et attente estimée d'après les vingt derniers accompagnements. */
  private async waiting({ tx, now }: Pick<Unit, 'tx' | 'now'>, id: string) {
    const { queueId, serviceId, priority, queuedAt, service } = await tx.session.findUniqueOrThrow({
      where: { id },
      select: {
        queueId: true,
        serviceId: true,
        priority: true,
        queuedAt: true,
        service: { select: { administrationId: true, routingMode: true } },
      },
    });
    const ahead = await tx.session.count({
      where: {
        state: 'QUEUED',
        endedAt: null,
        queueId,
        id: { not: id },
        OR: [{ priority: { gt: priority } }, { priority, queuedAt: { lt: queuedAt ?? now } }],
      },
    });
    const recent = await tx.session.findMany({
      where: { serviceId, state: 'IDLE', connectedAt: { not: null }, endedAt: { not: null } },
      select: { connectedAt: true, endedAt: true },
      orderBy: { endedAt: 'desc' },
      take: 20,
    });
    const total = recent.reduce(
      (sum, item) => sum + (item.endedAt!.getTime() - item.connectedAt!.getTime()) / 1_000,
      0,
    );
    const operators = (await this.engine.operators({ tx, now })).filter((operator) =>
      isEligible(operator, serviceId, service),
    );
    const position = ahead + 1;
    const duration = recent.length > 0 ? total / recent.length : DEFAULT_DURATION_SECONDS;
    return { position, estimatedSeconds: estimateWait(position, operators.length, duration) };
  }
}

const noSession = () => new NotFoundException('Aucune session en cours');
