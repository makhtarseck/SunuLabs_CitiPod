import type { Actor } from '../../src/auth/principal.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { QueuesService } from '../../src/modules/queue/queues.service.js';
import { InvitationsService } from '../../src/modules/sessions/invitations.service.js';
import { SessionEngine } from '../../src/modules/sessions/session-engine.service.js';
import { SessionVideo } from '../../src/modules/sessions/session-video.service.js';
import { SessionsService } from '../../src/modules/sessions/sessions.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { VideoServer } from '../../src/modules/video/video-server.service.js';
import type { RealtimeGateway } from '../../src/realtime/realtime.gateway.js';
import { connect, lower, staffActor, upper } from './support.js';

export const { owner, db, env, close } = connect();

export const emitted: { rooms: string[]; event: string; payload: object }[] = [];
export const realtime = {
  emit: (rooms: string[], event: string, payload: object) =>
    void emitted.push({ rooms, event, payload }),
} as unknown as RealtimeGateway;
export const audit = new AuditService();
/** Serveur vidéo en mémoire : salle → identités présentes. Les jetons, eux, sont réels. */
export const rooms = new Map<string, string[]>();
export const outage = { video: false, storage: false };
/** Stockage en mémoire : clé → contenu. Le vrai S3 est couvert par les scénarios e2e. */
export const files = new Map<string, Buffer>();
class MemoryStorage extends StorageService {
  private guard() {
    if (outage.storage) throw new Error('stockage injoignable');
  }
  override async put(key: string, body: Buffer) {
    this.guard();
    files.set(key, body);
  }
  override async get(key: string) {
    this.guard();
    const found = files.get(key);
    if (!found) throw new Error('objet absent');
    return found;
  }
  override async remove(key: string) {
    this.guard();
    files.delete(key);
  }
  override async removeAll(prefix: string) {
    this.guard();
    for (const key of files.keys()) if (key.startsWith(prefix)) files.delete(key);
  }
}
export const storage = new MemoryStorage(env);
class FakeVideoServer extends VideoServer {
  private guard() {
    if (outage.video) throw new Error('serveur vidéo injoignable');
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
export const video = new SessionVideo(db, audit, new FakeVideoServer(env));
export const engine = new SessionEngine(db, audit, realtime, video);
export const invitations = new InvitationsService(engine);
export const sessions = new SessionsService(db, engine);
export const queues = new QueuesService(db, audit, engine);

type Language = 'fr' | 'wo' | 'en';
interface Service {
  id: string;
  administrationId: string;
}

export const newAdministration = () =>
  owner.administration.create({ data: { code: upper('ADM'), name: 'Administration' } });

export async function newService(routingMode: 'DEDICATED' | 'SHARED', administrationId?: string) {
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

export async function newOperator(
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

export async function newTerminal(): Promise<Actor & { id: string }> {
  const code = upper('T');
  const { id: centerId } = await owner.center.create({
    data: { code: upper('C'), name: 'C', city: 'Dakar' },
  });
  const { id } = await owner.terminal.create({ data: { code, keycloakClientId: code, centerId } });
  return { id, requestId: null, principal: { kind: 'terminal', terminalId: id, centerId } };
}

export async function queued(serviceId: string | null, language: Language = 'fr') {
  const terminal = await newTerminal();
  await sessions.start(terminal, { language });
  return { terminal, session: await sessions.enqueue(terminal, { serviceId }) };
}

/** Borne et opérateur en communication. */
export async function connected() {
  const service = await newService('SHARED');
  const operator = await newOperator(null, [service]);
  await sessions.setAvailability(operator, true);
  const { terminal, session } = await queued(service.id);
  expect(session).toMatchObject({ state: 'CONNECTING', operator: { id: operator.id } });
  await sessions.accept(operator);
  return { service, operator, terminal, id: session.id };
}

/** L'affectation est globale : chaque test repart sans session ni opérateur en service. */
export async function reset() {
  await owner.session.updateMany({ where: { endedAt: null }, data: { endedAt: new Date() } });
  await owner.user.updateMany({ data: { availableSince: null } });
  emitted.length = 0;
  rooms.clear();
  outage.video = false;
  outage.storage = false;
  files.clear();
}
