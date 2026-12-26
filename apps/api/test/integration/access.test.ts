import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#prisma/client.js';
import type { Role } from '@citipod/shared';
import { Authenticator } from '../../src/auth/authenticator.service.js';
import { KioskTokens } from '../../src/auth/kiosk-tokens.service.js';
import type { Actor, StaffPrincipal } from '../../src/auth/principal.js';
import type { TokenVerifier } from '../../src/auth/token-verifier.service.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ScopedDatabase } from '../../src/database/scoped-database.service.js';
import { AuthorizationsService } from '../../src/modules/access/authorizations.service.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { TerminalPresence } from '../../src/realtime/terminal-presence.service.js';
import { testEnv } from '../fixtures.js';

const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.OWNER_DATABASE_URL }),
});
const env = testEnv({ DATABASE_URL: process.env.DATABASE_URL ?? '' });
const prisma = new PrismaService(env);
const db = new ScopedDatabase(prisma);
const audit = new AuditService();
const service = new AuthorizationsService(db, audit);

const administration = () =>
  owner.administration.create({ data: { code: randomUUID(), name: 'x' }, select: { id: true } });
const serviceIn = (administrationId: string) =>
  owner.service.create({
    data: { administrationId, code: randomUUID(), category: 'x', name: {} },
    select: { id: true },
  });
const userIn = (administrationId: string | null) =>
  owner.user.create({ data: { keycloakId: randomUUID(), administrationId, displayName: 'x' } });

/** Passe par le vrai Authenticator, avec un jeton supposé vérifié. */
async function actor(
  keycloakId: string,
  role: Role,
): Promise<Actor & { principal: StaffPrincipal }> {
  const verifier = {
    verify: async () => ({
      subject: keycloakId,
      clientId: 'citipod-staff',
      roles: [role],
      isTerminal: false,
      expiresAt: 0,
    }),
  } as unknown as TokenVerifier;
  const { principal } = await new Authenticator(
    env,
    verifier,
    db,
    new KioskTokens(env),
  ).authenticate('jeton');
  return { principal: principal as StaffPrincipal, requestId: 'requete-test' };
}

afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

it('habilite un opérateur mutualisé dans deux administrations, puis révoque', async () => {
  const [a, b] = await Promise.all([administration(), administration()]);
  const [serviceA, serviceB] = await Promise.all([serviceIn(a.id), serviceIn(b.id)]);
  const [shared, root] = await Promise.all([userIn(null), userIn(null)]);
  const superAdmin = await actor(root.keycloakId, 'super_admin');
  expect((await actor(shared.keycloakId, 'operator')).principal.administrationIds).toEqual([]);

  const first = await service.grant(superAdmin, { userId: shared.id, serviceId: serviceA.id });
  await service.grant(superAdmin, { userId: shared.id, serviceId: serviceB.id });
  const { principal } = await actor(shared.keycloakId, 'operator');
  expect([...principal.administrationIds].sort()).toEqual([a.id, b.id].sort());
  expect([...principal.serviceIds].sort()).toEqual([serviceA.id, serviceB.id].sort());

  await service.revoke(superAdmin, first.id);
  const after = await actor(shared.keycloakId, 'operator');
  expect(after.principal.administrationIds).toEqual([b.id]);

  const trail = await owner.auditEvent.findMany({ where: { resourceId: first.id } });
  expect(trail.map((event) => event.action)).toEqual([
    'authorization.granted',
    'authorization.revoked',
  ]);
  expect(trail[0]).toMatchObject({ actorId: root.id, requestId: 'requete-test' });
});

it('ignore une habilitation expirée', async () => {
  const a = await administration();
  const target = await serviceIn(a.id);
  const user = await userIn(null);
  await owner.operatorAuthorization.create({
    data: {
      userId: user.id,
      serviceId: target.id,
      administrationId: a.id,
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  expect((await actor(user.keycloakId, 'operator')).principal.administrationIds).toEqual([]);
});

it('limite un agency_admin à son administration, même habilité ailleurs', async () => {
  const [a, b] = await Promise.all([administration(), administration()]);
  const [serviceA, serviceB] = await Promise.all([serviceIn(a.id), serviceIn(b.id)]);
  const [admin, colleague, stranger] = await Promise.all([
    userIn(a.id),
    userIn(a.id),
    userIn(b.id),
  ]);
  await owner.operatorAuthorization.create({
    data: { userId: admin.id, serviceId: serviceB.id, administrationId: b.id },
  });
  const agencyAdmin = await actor(admin.keycloakId, 'agency_admin');
  const grant = (userId: string, serviceId: string) =>
    service.grant(agencyAdmin, { userId, serviceId });

  await expect(grant(colleague.id, serviceB.id)).rejects.toThrow('introuvable');
  await expect(grant(stranger.id, serviceA.id)).rejects.toThrow('introuvable');
  await grant(colleague.id, serviceA.id);
  await expect(grant(colleague.id, serviceA.id)).rejects.toThrow('déjà accordée');
  expect((await service.list(agencyAdmin)).map((item) => item.userId)).toEqual([colleague.id]);
});

it('met à jour la présence d’une borne, avec une seule trace par changement', async () => {
  const center = await owner.center.create({ data: { code: randomUUID(), name: 'x', city: 'x' } });
  const code = randomUUID();
  const terminal = await owner.terminal.create({
    data: { code, keycloakClientId: code, centerId: center.id },
  });
  const presence = new TerminalPresence(db, audit);
  const principal = { kind: 'terminal', terminalId: terminal.id, centerId: center.id } as const;
  await presence.set(principal, 'ONLINE');
  await presence.set(principal, 'ONLINE');
  await presence.beat([{ ...principal, kind: 'agent' }]);
  const stored = await owner.terminal.findUniqueOrThrow({ where: { id: terminal.id } });
  expect(stored.status).toBe('ONLINE');
  expect(stored.lastSeenAt).not.toBeNull();
  expect(stored.agentSeenAt).not.toBeNull();
  expect(await owner.auditEvent.count({ where: { resourceId: terminal.id } })).toBe(1);

  const statusAfterBeat = async (status: 'OFFLINE' | 'MAINTENANCE') => {
    await owner.terminal.update({ where: { id: terminal.id }, data: { status } });
    await presence.beat([principal]);
    return (await owner.terminal.findUniqueOrThrow({ where: { id: terminal.id } })).status;
  };
  // Sortie de maintenance : la borne, restée connectée, redevient en ligne d'elle-même.
  expect(await statusAfterBeat('OFFLINE')).toBe('ONLINE');
  expect(await statusAfterBeat('MAINTENANCE')).toBe('MAINTENANCE');
});
