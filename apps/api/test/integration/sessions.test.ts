import { decodeJwt } from 'jose';
import type { Actor } from '../../src/auth/principal.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { QueuesService } from '../../src/modules/queue/queues.service.js';
import { InvitationsService } from '../../src/modules/sessions/invitations.service.js';
import { SessionEngine } from '../../src/modules/sessions/session-engine.service.js';
import { DELAYS } from '../../src/modules/sessions/session-policy.js';
import { SessionVideo } from '../../src/modules/sessions/session-video.service.js';
import { SessionsService } from '../../src/modules/sessions/sessions.service.js';
import { VideoServer } from '../../src/modules/video/video-server.service.js';
import type { RealtimeGateway } from '../../src/realtime/realtime.gateway.js';
import { connect, lower, staffActor, upper } from './support.js';

const { owner, db, env, close } = connect();

const emitted: { rooms: string[]; event: string; payload: object }[] = [];
const realtime = {
  emit: (rooms: string[], event: string, payload: object) =>
    void emitted.push({ rooms, event, payload }),
} as unknown as RealtimeGateway;
const audit = new AuditService();
/** Serveur vidéo en mémoire : salle → identités présentes. Les jetons, eux, sont réels. */
const rooms = new Map<string, string[]>();
let videoDown = false;
class FakeVideoServer extends VideoServer {
  private guard() {
    if (videoDown) throw new Error('serveur vidéo injoignable');
  }
  override async assertAvailable() {
    this.guard();
  }
  override async rooms() {
    this.guard();
    return [...rooms.keys()];
  }
  override async identities(room: string) {
    return rooms.get(room) ?? [];
  }
  override async close(room: string) {
    this.guard();
    rooms.delete(room);
  }
  override async remove(room: string, identity: string) {
    this.guard();
    rooms.set(
      room,
      (rooms.get(room) ?? []).filter((item) => item !== identity),
    );
  }
}
const video = new SessionVideo(db, audit, new FakeVideoServer(env));
const engine = new SessionEngine(db, audit, realtime, video);
const invitations = new InvitationsService(engine);
const sessions = new SessionsService(db, engine);
const queues = new QueuesService(db, audit, engine);

type Language = 'fr' | 'wo' | 'en';
interface Service {
  id: string;
  administrationId: string;
}
let centerId: string;

const newAdministration = () =>
  owner.administration.create({ data: { code: upper('ADM'), name: 'Administration' } });

async function newService(routingMode: 'DEDICATED' | 'SHARED', administrationId?: string) {
  const id = administrationId ?? (await newAdministration()).id;
  const service = await owner.service.create({
    data: {
      administrationId: id,
      code: lower('s'),
      category: 'test',
      name: { fr: 'S' },
      routingMode,
    },
  });
  await owner.queue.create({
    data: { administrationId: id, serviceId: service.id, name: 'principale' },
  });
  return service;
}

async function newOperator(
  administrationId: string | null,
  services: Service[],
  languages: Language[] = ['fr'],
): Promise<Actor & { id: string }> {
  const user = await owner.user.create({
    data: {
      keycloakId: crypto.randomUUID(),
      displayName: 'Opérateur',
      administrationId,
      languages,
      authorizations: {
        create: services.map((item) => ({
          serviceId: item.id,
          administrationId: item.administrationId,
        })),
      },
    },
  });
  const actor = staffActor('operator', administrationId, user.id);
  Object.assign(actor.principal, {
    serviceIds: services.map((item) => item.id),
    administrationIds: services.map((item) => item.administrationId),
  });
  return { ...actor, id: user.id };
}

async function newTerminal(): Promise<Actor & { id: string }> {
  const code = upper('T');
  const { id } = await owner.terminal.create({ data: { code, keycloakClientId: code, centerId } });
  return { id, requestId: null, principal: { kind: 'terminal', terminalId: id, centerId } };
}

async function queued(serviceId: string | null, language: Language = 'fr') {
  const terminal = await newTerminal();
  await sessions.start(terminal, { language });
  return { terminal, session: await sessions.enqueue(terminal, { serviceId }) };
}

/** Borne et opérateur en communication. */
async function connected() {
  const service = await newService('SHARED');
  const operator = await newOperator(null, [service]);
  await sessions.setAvailability(operator, true);
  const { terminal, session } = await queued(service.id);
  expect(session).toMatchObject({ state: 'CONNECTING', operator: { id: operator.id } });
  await sessions.accept(operator);
  return { service, operator, terminal, id: session.id };
}

const ago = (ms: number) => new Date(Date.now() - ms);
const GONE = DELAYS.presence + 5_000;
const seen = {
  terminal: (id: string, lastSeenAt: Date) =>
    owner.terminal.update({ where: { id }, data: { lastSeenAt } }),
  operator: (id: string, lastSeenAt: Date) =>
    owner.user.update({ where: { id }, data: { lastSeenAt } }),
};
const age = (id: string, ms: number) =>
  owner.session.update({ where: { id }, data: { stateChangedAt: ago(ms) } });
const stateOf = async (id: string) =>
  (await owner.session.findUniqueOrThrow({ where: { id } })).state;

beforeAll(async () => {
  const center = await owner.center.create({
    data: { code: upper('C'), name: 'C', city: 'Dakar' },
  });
  centerId = center.id;
});
// Chaque test repart sans session ni opérateur en service, puisque l'affectation est globale.
beforeEach(async () => {
  await owner.session.updateMany({ where: { endedAt: null }, data: { endedAt: new Date() } });
  await owner.user.updateMany({ data: { availableSince: null } });
  emitted.length = 0;
  rooms.clear();
  videoDown = false;
});
afterAll(close);

describe('affectation', () => {
  it('configuration A : attend un opérateur de l’administration', async () => {
    const service = await newService('DEDICATED');
    const outsider = await newOperator(null, [service]);
    await sessions.setAvailability(outsider, true);
    const { session } = await queued(service.id);
    expect(session).toMatchObject({
      state: 'QUEUED',
      waiting: { position: 1, estimatedSeconds: null },
    });

    const own = await newOperator(service.administrationId, [service]);
    const status = await sessions.setAvailability(own, true);
    expect(status.session).toMatchObject({ id: session.id, state: 'CONNECTING' });
  });

  it('configuration B : un opérateur mutualisé sert deux administrations', async () => {
    const [a, b] = [await newService('SHARED'), await newService('SHARED')];
    const operator = await newOperator(null, [a, b]);
    const first = await queued(a.id);
    const second = await queued(b.id);
    const status = await sessions.setAvailability(operator, true);
    expect(status.session?.id).toBe(first.session.id);
    await sessions.accept(operator);
    await sessions.closeOwn(operator);
    expect((await sessions.operatorStatus(operator)).session?.id).toBe(second.session.id);
  });

  it('préfère un opérateur qui parle la langue du citoyen', async () => {
    const service = await newService('SHARED');
    const french = await newOperator(null, [service], ['fr']);
    const wolof = await newOperator(null, [service], ['wo']);
    await sessions.setAvailability(french, true);
    const { session } = await queued(service.id, 'wo');
    expect(session.state).toBe('QUEUED');
    await sessions.setAvailability(wolof, true);
    expect((await sessions.operatorStatus(wolof)).session?.id).toBe(session.id);
  });

  it('ignore une habilitation expirée et un opérateur absent', async () => {
    const service = await newService('SHARED');
    const [expired, absent] = [
      await newOperator(null, [service]),
      await newOperator(null, [service]),
    ];
    await owner.operatorAuthorization.updateMany({
      where: { userId: expired.id },
      data: { expiresAt: ago(1_000) },
    });
    await sessions.setAvailability(expired, true);
    await sessions.setAvailability(absent, true);
    await seen.operator(absent.id, ago(GONE));
    expect((await queued(service.id)).session.state).toBe('QUEUED');
  });

  it('n’affecte jamais deux fois un opérateur, même avec dix demandes simultanées', async () => {
    const service = await newService('SHARED');
    const operators = [await newOperator(null, [service]), await newOperator(null, [service])];
    for (const operator of operators) await sessions.setAvailability(operator, true);
    const terminals = await Promise.all(Array.from({ length: 10 }, newTerminal));
    for (const terminal of terminals) await sessions.start(terminal, { language: 'fr' });
    const results = await Promise.all(
      terminals.map((terminal) => sessions.enqueue(terminal, { serviceId: service.id })),
    );
    const assigned = results.filter((item) => item.state === 'CONNECTING');
    expect(new Set(assigned.map((item) => item.operator?.id))).toEqual(
      new Set(operators.map((item) => item.id)),
    );
    expect(assigned).toHaveLength(2);
    const positions = results.flatMap((item) => item.waiting?.position ?? []);
    expect(positions.sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('remet en file, en priorité, une demande restée sans réponse', async () => {
    const service = await newService('SHARED');
    const [silent, other] = [
      await newOperator(null, [service]),
      await newOperator(null, [service]),
    ];
    await sessions.setAvailability(silent, true);
    const { session } = await queued(service.id);
    const { session: later } = await queued(service.id);
    await age(session.id, DELAYS.answer + 1_000);
    await engine.sweep();
    expect(await sessions.operatorStatus(silent)).toEqual({
      available: false,
      session: null,
      invitation: null,
    });
    const status = await sessions.setAvailability(other, true);
    expect(status.session?.id).toBe(session.id);
    expect(await stateOf(later.id)).toBe('QUEUED');
  });

  it('refuse les files fermées et les services inactifs', async () => {
    const service = await newService('SHARED');
    const supervisor = staffActor('supervisor', service.administrationId);
    const queue = (await queues.overview(supervisor))[0]!;
    await queues.update(supervisor, queue.id, { isOpen: false });
    await expect(queued(service.id)).rejects.toThrow('ne prend plus');
    await queues.update(supervisor, queue.id, { isOpen: true });
    const { session } = await queued(service.id);
    await owner.service.update({ where: { id: service.id }, data: { isActive: false } });
    await engine.sweep();
    expect(await stateOf(session.id)).toBe('SERVICE_UNAVAILABLE');
    await expect(queued(service.id)).rejects.toThrow('introuvable');
  });
});

describe('parcours', () => {
  it('va de l’accueil à l’accueil, sans action hors de son état', async () => {
    const { operator, terminal, id } = await connected();
    // Seul l'opérateur, ou une annulation, sort le citoyen d'un accompagnement.
    await expect(sessions.enqueue(terminal, { serviceId: null })).rejects.toThrow('impossible');
    await expect(sessions.leaveQueue(terminal)).rejects.toThrow('impossible');
    await expect(sessions.accept(operator)).rejects.toThrow('impossible');
    await expect(sessions.cleaned(terminal)).rejects.toThrow('impossible');
    await expect(sessions.start(terminal, { language: 'fr' })).rejects.toThrow('déjà ouverte');

    await sessions.closeOwn(operator);
    expect((await sessions.currentOfTerminal(terminal)).session?.state).toBe('SESSION_CLOSING');
    expect(await sessions.operatorStatus(operator)).toEqual({
      available: true,
      session: null,
      invitation: null,
    });
    await sessions.cleaned(terminal);
    expect(await sessions.currentOfTerminal(terminal)).toEqual({ session: null });

    const trail = await owner.auditEvent.findMany({
      where: { resourceId: id },
      orderBy: { id: 'asc' },
    });
    const steps = trail.map((event) => (event.metadata as { to: string }).to);
    expect(steps).toEqual([
      'SERVICE_SELECTION',
      'QUEUED',
      'CONNECTING',
      'CONNECTED',
      'SESSION_CLOSING',
      'IDLE',
    ]);
  });

  it('prévient la borne et l’opérateur, une fois la base à jour', async () => {
    const { operator, terminal, id } = await connected();
    const last = emitted.filter((item) => item.event === 'session.changed').at(-1);
    expect(last?.rooms.sort()).toEqual([`terminal:${terminal.id}`, `user:${operator.id}`].sort());
    expect(last?.payload).toEqual({ sessionId: id, state: 'CONNECTED', revision: 4 });
  });

  it('refuse une session sur une borne en maintenance', async () => {
    const terminal = await newTerminal();
    await owner.terminal.update({ where: { id: terminal.id }, data: { status: 'MAINTENANCE' } });
    await expect(sessions.start(terminal, { language: 'fr' })).rejects.toThrow('maintenance');
  });

  it('empêche en base deux sessions actives sur une borne', async () => {
    const { terminal } = await connected();
    await expect(owner.session.create({ data: { terminalId: terminal.id } })).rejects.toThrow();
  });
});

describe('interruptions', () => {
  it('coupure de la borne : reprise au même endroit, confirmée par l’opérateur', async () => {
    const { operator, terminal, id } = await connected();
    await owner.session.update({ where: { id }, data: { state: 'FORM_ACTIVE' } });
    await seen.terminal(terminal.id, ago(GONE));
    await engine.sweep();
    expect(await stateOf(id)).toBe('CONNECTION_LOST');
    await expect(sessions.resumeOnOperator(operator)).rejects.toThrow('impossible');

    await seen.terminal(terminal.id, new Date());
    await engine.sweep();
    expect(await stateOf(id)).toBe('SESSION_RECOVERY');
    // Une autre personne a pu prendre la place : la borne ne reprend pas seule.
    expect((await sessions.resumeOnTerminal(terminal)).state).toBe('SESSION_RECOVERY');
    expect((await sessions.resumeOnOperator(operator)).state).toBe('FORM_ACTIVE');
  });

  it('coupure en file : le citoyen confirme et garde sa place', async () => {
    const service = await newService('SHARED');
    const first = await queued(service.id);
    await queued(service.id);
    await seen.terminal(first.terminal.id, ago(GONE));
    await engine.sweep();
    expect(await stateOf(first.session.id)).toBe('CONNECTION_LOST');
    const resumed = await sessions.resumeOnTerminal(first.terminal);
    expect(resumed).toMatchObject({ state: 'QUEUED', waiting: { position: 1 } });
  });

  it('borne jamais revenue : session annulée et opérateur libéré', async () => {
    const { operator, terminal, id } = await connected();
    await seen.terminal(terminal.id, ago(GONE));
    await engine.sweep();
    await age(id, DELAYS.recovery + 1_000);
    await engine.sweep();
    expect(await stateOf(id)).toBe('SESSION_CANCELLED');
    expect(await sessions.operatorStatus(operator)).toEqual({
      available: true,
      session: null,
      invitation: null,
    });
  });

  it('opérateur disparu : un autre prend la suite', async () => {
    const { service, operator, id } = await connected();
    await seen.operator(operator.id, ago(GONE));
    await engine.sweep();
    expect(await stateOf(id)).toBe('OPERATOR_DISCONNECTED');
    const other = await newOperator(null, [service]);
    await sessions.setAvailability(other, true);
    await age(id, DELAYS.operatorReturn + 1_000);
    await engine.sweep();
    expect((await sessions.operatorStatus(other)).session?.id).toBe(id);
    expect((await sessions.operatorStatus(operator)).available).toBe(false);
  });

  it('un dossier en cours de transmission ne s’annule pas, même après une coupure', async () => {
    const { terminal, id } = await connected();
    await owner.session.update({
      where: { id },
      data: { state: 'SESSION_RECOVERY', resumeState: 'SUBMISSION' },
    });
    await expect(sessions.cancel(terminal)).rejects.toThrow('impossible');
  });
});

describe('transfert et supervision', () => {
  it('transfère vers un autre service, puis vers un collègue', async () => {
    const { service, operator, id } = await connected();
    const other = await newService('SHARED');
    await sessions.transferOwn(operator, { serviceId: other.id });
    expect(await stateOf(id)).toBe('QUEUED');

    const [first, second] = [await newOperator(null, [other]), await newOperator(null, [other])];
    await sessions.setAvailability(first, true);
    await sessions.accept(first);
    await expect(sessions.transferOwn(first, { operatorId: second.id })).rejects.toThrow(
      'pas disponible',
    );
    await sessions.setAvailability(second, true);
    expect((await sessions.colleagues(first)).map((item) => item.id)).toEqual([second.id]);
    // Un opérateur libre mais non habilité n'est pas proposé.
    await expect(sessions.transferOwn(first, { operatorId: operator.id })).rejects.toThrow();
    await sessions.transferOwn(first, { operatorId: second.id });
    expect((await sessions.operatorStatus(second)).session?.id).toBe(id);
    expect((await sessions.operatorStatus(first)).session).toBeNull();
    // L'administration de départ garde la trace du transfert.
    const trace = await owner.auditEvent.count({
      where: { resourceId: id, administrationId: service.administrationId },
    });
    expect(trace).toBeGreaterThan(0);
  });

  it('isole deux sessions simultanées et les administrations', async () => {
    const one = await connected();
    const two = await connected();
    expect((await sessions.currentOfTerminal(one.terminal)).session?.id).toBe(one.id);
    expect((await sessions.operatorStatus(two.operator)).session?.id).toBe(two.id);

    const list = async (actor: Actor) =>
      (await sessions.list(actor, { limit: 50 })).items.map((item) => item.id);
    expect(await list(one.operator)).toEqual([one.id]);
    const supervisor = staffActor('supervisor', one.service.administrationId);
    expect(await list(supervisor)).toEqual([one.id]);
    await expect(sessions.close(supervisor, two.id)).rejects.toThrow('Aucune session');
    expect((await sessions.close(supervisor, one.id)).state).toBe('SESSION_CLOSING');
    expect(await stateOf(two.id)).toBe('CONNECTED');
  });

  it('compte les demandes et les opérateurs par file', async () => {
    const { service } = await connected();
    await queued(service.id);
    const supervisor = staffActor('supervisor', service.administrationId);
    expect(await queues.overview(supervisor)).toMatchObject([
      { serviceId: service.id, waiting: 1, operatorsOnDuty: 1, operatorsFree: 0 },
    ]);
    const stranger = staffActor('supervisor', (await newAdministration()).id);
    expect(await queues.overview(stranger)).toEqual([]);
  });

  it('confie l’assistance générale à un mutualisé, qui oriente ensuite', async () => {
    const service = await newService('SHARED');
    const operator = await newOperator(null, [service]);
    await sessions.setAvailability(operator, true);
    const { session } = await queued(null);
    expect(session).toMatchObject({ state: 'CONNECTING', service: null });
    await sessions.accept(operator);
    await sessions.transferOwn(operator, { serviceId: service.id });
    expect((await sessions.operatorStatus(operator)).session).toMatchObject({
      id: session.id,
      service: { id: service.id },
    });
  });
});

describe('visio', () => {
  /** Demande un accès et entre dans la salle, comme le ferait un client. */
  const enter = async (actor: Actor, as: 'terminal' | 'operator' | 'guest') => {
    const { token } = await video.join(actor, as);
    const claims = decodeJwt(token) as { sub: string; name?: string; video: { room: string } };
    const { room } = claims.video;
    rooms.set(room, [...(rooms.get(room) ?? []), claims.sub]);
    return { ...claims, room };
  };
  /** Une surveillance complète ; les fermetures immédiates n'y changent rien. */
  const present = async (room: string) => {
    await video.reconcile();
    return rooms.get(room) ?? null;
  };
  const invited = async () => {
    const call = await connected();
    const guest = await newOperator(null, [call.service]);
    await sessions.setAvailability(guest, true);
    await invitations.invite(call.operator, guest.id);
    return { ...call, guest };
  };

  it('ouvre la même salle aux deux, sans nommer le citoyen ni permettre d’enregistrer', async () => {
    const { operator, terminal } = await connected();
    const citizen = await enter(terminal, 'terminal');
    const staff = await enter(operator, 'operator');
    expect(citizen.room).toBe(staff.room);
    expect(citizen.name).toBeUndefined();
    expect(staff.name).toBe('Opérateur');
    expect(citizen.video).toEqual({
      room: citizen.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: ['camera', 'microphone'],
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    expect(await present(citizen.room)).toEqual(['citizen', `staff-${operator.id}`]);
  });

  it('reste fermée avant l’acceptation et après la clôture', async () => {
    const service = await newService('SHARED');
    const operator = await newOperator(null, [service]);
    await sessions.setAvailability(operator, true);
    const { terminal } = await queued(service.id);
    await expect(video.join(terminal, 'terminal')).rejects.toThrow('pas ouverte');
    await sessions.accept(operator);
    const { room } = await enter(terminal, 'terminal');
    await sessions.closeOwn(operator);
    await expect(video.join(terminal, 'terminal')).rejects.toThrow('Aucune session');
    await expect(video.join(operator, 'operator')).rejects.toThrow('Aucune session');
    expect(await present(room)).toBeNull();
  });

  it('change de salle au transfert, même si le serveur vidéo était en panne', async () => {
    const { service, operator, terminal } = await connected();
    const before = await enter(operator, 'operator');
    const next = await newOperator(null, [service]);
    await sessions.setAvailability(next, true);
    videoDown = true;
    await sessions.transferOwn(operator, { operatorId: next.id });
    await sessions.accept(next);
    await expect(video.join(terminal, 'terminal')).rejects.toThrow('injoignable');
    videoDown = false;
    expect((await enter(terminal, 'terminal')).room).not.toBe(before.room);
    await expect(video.join(operator, 'operator')).rejects.toThrow('Aucune session');
    // L'ancien opérateur était resté dans l'ancienne salle : elle est fermée.
    expect(await present(before.room)).toBeNull();
  });

  it('garde la salle pendant une coupure, pour reconnaître le citoyen avant de reprendre', async () => {
    const { operator, terminal } = await connected();
    const { room } = await enter(operator, 'operator');
    await seen.terminal(terminal.id, ago(GONE));
    await engine.sweep();
    await seen.terminal(terminal.id, new Date());
    await engine.sweep();
    expect((await enter(terminal, 'terminal')).room).toBe(room);
  });

  it('exclut un compte désactivé et un inconnu', async () => {
    const { operator, terminal } = await connected();
    const { room } = await enter(terminal, 'terminal');
    await enter(operator, 'operator');
    rooms.get(room)!.push('staff-inconnu');
    await owner.user.update({ where: { id: operator.id }, data: { isActive: false } });
    expect(await present(room)).toEqual(['citizen']);
  });

  it('ne touche pas aux salles d’une autre application', async () => {
    rooms.set('autre-salle', ['x']);
    expect(await present('autre-salle')).toEqual(['x']);
  });

  it('invite un collègue, qui n’entre qu’après avoir accepté, puis le retire', async () => {
    const { operator, guest, id } = await invited();
    expect((await sessions.operatorStatus(guest)).invitation).toMatchObject({
      id,
      guestJoinedAt: null,
    });
    await expect(video.join(guest, 'guest')).rejects.toThrow('Aucune session');
    await expect(video.join(guest, 'operator')).rejects.toThrow('Aucune session');
    await expect(invitations.invite(operator, guest.id)).rejects.toThrow('déjà invité');
    await invitations.accept(guest);
    const { room } = await enter(guest, 'guest');
    await enter(operator, 'operator');
    expect(await present(room)).toHaveLength(2);

    await invitations.remove(operator);
    expect(await present(room)).toEqual([`staff-${operator.id}`]);
    await expect(video.join(guest, 'guest')).rejects.toThrow('Aucune session');
    // L'invité ne pilote jamais la session.
    await expect(sessions.closeOwn(guest)).rejects.toThrow('Aucune session');
  });

  it('n’affecte aucune demande à un invité, puis le libère', async () => {
    const { service, guest } = await invited();
    const { session } = await queued(service.id);
    expect(session.state).toBe('QUEUED');
    await invitations.leave(guest);
    expect((await sessions.operatorStatus(guest)).session?.id).toBe(session.id);
  });

  it('service dédié : un mutualisé habilité peut être invité, pas reprendre la session', async () => {
    const service = await newService('DEDICATED');
    const operator = await newOperator(service.administrationId, [service]);
    const mutual = await newOperator(null, [service]);
    await sessions.setAvailability(operator, true);
    await sessions.setAvailability(mutual, true);
    await queued(service.id);
    await sessions.accept(operator);
    expect(await sessions.colleagues(operator)).toMatchObject([
      { id: mutual.id, canTakeOver: false },
    ]);
    await expect(sessions.transferOwn(operator, { operatorId: mutual.id })).rejects.toThrow(
      'pas disponible',
    );
    await invitations.invite(operator, mutual.id);
    await invitations.accept(mutual);
  });

  it('refuse un collègue non habilité', async () => {
    const { operator } = await connected();
    const stranger = await newOperator(null, [await newService('SHARED')]);
    await sessions.setAvailability(stranger, true);
    await expect(invitations.invite(operator, stranger.id)).rejects.toThrow('pas disponible');
  });

  it('oublie une invitation sans réponse', async () => {
    const { guest, id } = await invited();
    await owner.session.update({
      where: { id },
      data: { guestInvitedAt: ago(DELAYS.answer + 1_000) },
    });
    await engine.sweep();
    expect((await sessions.operatorStatus(guest)).invitation).toBeNull();
    expect(await stateOf(id)).toBe('CONNECTED');
  });

  it('peut confier la session à l’invité', async () => {
    const { operator, guest, id } = await invited();
    await invitations.accept(guest);
    await sessions.transferOwn(operator, { operatorId: guest.id });
    const status = await sessions.operatorStatus(guest);
    expect(status).toMatchObject({ session: { id, state: 'CONNECTING' }, invitation: null });
  });
});
