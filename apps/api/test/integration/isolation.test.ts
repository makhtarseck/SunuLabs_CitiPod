import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '#prisma/client.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ScopedDatabase } from '../../src/database/scoped-database.service.js';
import { testEnv } from '../fixtures.js';

// Le propriétaire prépare les données ; l'API utilise le rôle soumis aux politiques RLS.
const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.OWNER_DATABASE_URL }),
});
const prisma = new PrismaService(testEnv({ DATABASE_URL: process.env.DATABASE_URL ?? '' }));
const db = new ScopedDatabase(prisma);
const suffix = Date.now().toString(36);

let a: { id: string };
let b: { id: string };
let terminals: { id: string }[];

beforeAll(async () => {
  const create = (code: string) =>
    owner.administration.create({ data: { code: `${code}-${suffix}`, name: code } });
  a = await create('A');
  b = await create('B');
  for (const [administration, isActive] of [
    [a, true],
    [b, true],
    [b, false],
  ] as const) {
    await owner.service.create({
      data: {
        administrationId: administration.id,
        code: `service-${suffix}-${isActive}`,
        category: 'test',
        name: {},
        isActive,
      },
    });
  }
  const center = await owner.center.create({
    data: { code: `C-${suffix}`, name: 'C', city: 'Dakar' },
  });
  terminals = [];
  for (const n of [1, 2]) {
    const code = `T${n}-${suffix}`;
    const terminal = await owner.terminal.create({
      data: { code, keycloakClientId: code, centerId: center.id },
    });
    terminals.push(terminal);
    await owner.session.create({ data: { terminalId: terminal.id, administrationId: a.id } });
  }
});
afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

const inA = () => ({ kind: 'administrations', administrationIds: [a.id] }) as const;
const code = { contains: suffix };

it('ne renvoie rien sans périmètre', async () => {
  expect(await owner.service.count()).toBeGreaterThan(0);
  expect(await prisma.service.count()).toBe(0);
  expect(await prisma.administration.count()).toBe(0);
});

it('limite une lecture sans filtre à ses administrations', async () => {
  const services = await db.run(inA(), (tx) => tx.service.findMany());
  expect(services).toHaveLength(1);
  expect(services[0]?.administrationId).toBe(a.id);
});

it('refuse d’écrire dans une autre administration', async () => {
  const create = db.run(inA(), (tx) =>
    tx.service.create({
      data: { administrationId: b.id, code: `pirate-${suffix}`, category: 'x', name: {} },
    }),
  );
  await expect(create).rejects.toThrow();
  const moved = db.run(inA(), (tx) => tx.service.updateMany({ data: { administrationId: b.id } }));
  await expect(moved).rejects.toThrow();
  const updated = await db.run(inA(), (tx) =>
    tx.service.updateMany({ where: { administrationId: b.id }, data: { category: 'x' } }),
  );
  expect(updated.count).toBe(0);
});

it('donne tout à la plateforme et rien à une liste vide', async () => {
  expect(await db.asSystem((tx) => tx.service.count({ where: { code } }))).toBe(3);
  const none = { kind: 'administrations', administrationIds: [] } as const;
  expect(await db.run(none, (tx) => tx.service.count())).toBe(0);
});

it('limite une borne aux services actifs et à ses propres sessions', async () => {
  const scope = { kind: 'terminal', terminalId: terminals[0]!.id } as const;
  const services = await db.run(scope, (tx) => tx.service.findMany({ where: { code } }));
  expect(services.map((service) => service.isActive)).toEqual([true, true]);
  const sessions = await db.run(scope, (tx) => tx.session.findMany());
  expect(sessions.map((session) => session.terminalId)).toEqual([terminals[0]!.id]);
  expect(await db.run(scope, (tx) => tx.user.count())).toBe(0);
});

it('ne laisse aucun périmètre sur la connexion après la transaction', async () => {
  await Promise.all(Array.from({ length: 20 }, () => db.asSystem((tx) => tx.service.count())));
  expect(await prisma.service.count()).toBe(0);
});

it('garde le journal d’audit en ajout seul', async () => {
  const event = { actorType: 'system', action: `test.${suffix}`, resourceType: 'test' };
  await db.asSystem((tx) => tx.auditEvent.create({ data: event }));
  await expect(db.asSystem((tx) => tx.auditEvent.deleteMany())).rejects.toThrow();
  await expect(
    db.asSystem((tx) => tx.auditEvent.updateMany({ data: { action: 'x' } })),
  ).rejects.toThrow();
});

it('refuse un identifiant de périmètre malformé', () => {
  const bad = { kind: 'administrations', administrationIds: ["x','y"] } as const;
  expect(() => db.run(bad, (tx) => tx.service.count())).toThrow('invalide');
});
