import { randomUUID } from 'node:crypto';
import {
  administrationSchema,
  authorizationsSchema,
  centerSchema,
  createdStaffSchema,
  createdTerminalSchema,
  formTemplateSchema,
  formVersionSchema,
  formDefinitionSchema,
  pageOf,
  type Role,
  savedVersionSchema,
  serviceSchema,
  staffDetailSchema,
  staffSchema,
  terminalSchema,
} from '@citipod/shared';
import type { KeycloakAdmin } from '../../src/identity/keycloak-admin.service.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { AuthorizationsService } from '../../src/modules/access/authorizations.service.js';
import { createStaffSchema, StaffService } from '../../src/modules/access/staff.service.js';
import {
  CatalogService,
  createServiceSchema,
  searchCatalogSchema,
} from '../../src/modules/catalog/catalog.service.js';
import { TemplatesService } from '../../src/modules/forms/templates.service.js';
import { TerminalsService } from '../../src/modules/terminals/terminals.service.js';
import type { RealtimeGateway } from '../../src/realtime/realtime.gateway.js';
import { connect, lower, staffActor, upper } from './support.js';

const { owner, db, env, close } = connect();
afterAll(close);

/** Keycloak en mémoire. Le vrai est couvert par « make e2e ». */
const accounts = new Map<string, { roles: Role[]; enabled: boolean }>();
const clients = new Map<string, boolean>();
let keycloakDown = false;
const account = (id: string) => {
  if (keycloakDown) throw new Error('Keycloak indisponible');
  const found = accounts.get(id);
  if (!found) throw new Error('compte absent');
  return found;
};
const keycloak = {
  createStaff: async () => {
    const id = randomUUID();
    accounts.set(id, { roles: [], enabled: true });
    return id;
  },
  getStaff: async (id: string) => ({ username: 'x', email: null, enabled: account(id).enabled }),
  getRoles: async (id: string) => account(id).roles,
  setRoles: async (id: string, roles: Role[]) => void (account(id).roles = roles),
  setStaffEnabled: async (id: string, enabled: boolean) => void (account(id).enabled = enabled),
  resetPassword: async () => {},
  deleteStaff: async (id: string) => void accounts.delete(id),
  createTerminal: async (id: string) => {
    clients.set(id, true);
    return 'secret-genere';
  },
  setTerminalEnabled: async (id: string, enabled: boolean) => void clients.set(id, enabled),
  rotateTerminalSecret: async () => 'nouveau-secret',
  deleteTerminal: async (id: string) => void clients.delete(id),
} as unknown as KeycloakAdmin;
const disconnected: string[] = [];
const emitted: object[] = [];
const realtime = {
  disconnect: (room: string) => void disconnected.push(room),
  emit: (rooms: string[], event: string, payload: object) =>
    void emitted.push({ rooms, event, payload }),
} as unknown as RealtimeGateway;

const audit = new AuditService();
const staff = new StaffService(db, keycloak, audit, realtime);
const terminals = new TerminalsService(db, keycloak, audit, realtime);
const catalog = new CatalogService(db, audit, env);
const root = staffActor('super_admin');

const newAdministration = () =>
  catalog.createAdministration(root, { code: upper('ADM'), name: 'Administration' });
const newStaff = (roles: Role[], administrationId: string | null = null) =>
  createStaffSchema.parse({
    username: lower('u'),
    email: 'test@citipod.test',
    firstName: 'Prénom',
    lastName: 'Nom',
    roles,
    administrationId,
  });
const page = { limit: 50 };

describe('personnel', () => {
  it('crée un compte, sans jamais écrire le mot de passe dans l’audit', async () => {
    const { id: administrationId } = await newAdministration();
    const created = await staff.create(root, newStaff(['operator'], administrationId));
    expect(created.temporaryPassword.length).toBeGreaterThan(20);
    expect(await staff.get(root, created.id)).toMatchObject({ roles: ['operator'] });
    const trail = await owner.auditEvent.findMany({ where: { resourceId: created.id } });
    expect(trail).toHaveLength(1);
    expect(JSON.stringify(trail)).not.toContain(created.temporaryPassword);
  });

  it('supprime le compte Keycloak si la base refuse', async () => {
    const before = accounts.size;
    await expect(staff.create(root, newStaff(['operator'], randomUUID()))).rejects.toThrow();
    expect(accounts.size).toBe(before);
  });

  it('limite un agency_admin à ses opérateurs et superviseurs', async () => {
    const [a, b] = [await newAdministration(), await newAdministration()];
    const agency = staffActor('agency_admin', a.id);
    const mine = await staff.create(agency, newStaff(['operator']));
    expect(mine.administrationId).toBe(a.id);

    const refused = 'hors de';
    await expect(staff.create(agency, newStaff(['agency_admin']))).rejects.toThrow(refused);
    await expect(staff.create(agency, newStaff(['operator'], b.id))).rejects.toThrow(refused);
    await expect(staff.update(agency, mine.id, { roles: ['super_admin'] })).rejects.toThrow(
      refused,
    );

    const peer = await staff.create(root, newStaff(['agency_admin'], a.id));
    await expect(staff.update(agency, peer.id, { isActive: false })).rejects.toThrow(refused);
    await expect(staff.resetPassword(agency, peer.id)).rejects.toThrow(refused);

    const other = await staff.create(root, newStaff(['operator'], b.id));
    await expect(staff.get(agency, other.id)).rejects.toThrow('introuvable');
    const listed = await staff.list(agency, page);
    expect(listed.items.map((item) => item.id).sort()).toEqual([mine.id, peer.id].sort());
  });

  it('désactive en base même si Keycloak est en panne, et coupe la connexion', async () => {
    const user = await staff.create(root, newStaff(['operator']));
    keycloakDown = true;
    await expect(staff.update(root, user.id, { isActive: false })).rejects.toThrow();
    keycloakDown = false;
    expect(disconnected).toContain(`user:${user.id}`);
    expect((await owner.user.findUniqueOrThrow({ where: { id: user.id } })).isActive).toBe(false);
  });

  it('interdit de modifier ses propres droits', async () => {
    const user = await staff.create(root, newStaff(['super_admin']));
    const self = staffActor('super_admin', null, user.id);
    await expect(staff.update(self, user.id, { isActive: false })).rejects.toThrow('propre compte');
    await expect(staff.resetPassword(self, user.id)).rejects.toThrow('propre compte');
  });

  it('exige un rattachement cohérent avec le rôle', async () => {
    const { id } = await newAdministration();
    await expect(staff.create(root, newStaff(['agency_admin']))).rejects.toThrow('rattaché');
    await expect(staff.create(root, newStaff(['super_admin'], id))).rejects.toThrow('rattaché');
  });
});

describe('bornes', () => {
  const newTerminal = async () => {
    const center = await terminals.createCenter(root, {
      code: upper('CTR'),
      name: 'Centre',
      city: 'Bargny',
    });
    return terminals.create(root, { code: upper('BORNE'), centerId: center.id });
  };

  it('enregistre une borne, puis la désactive partout', async () => {
    const terminal = await newTerminal();
    const { clientId, clientSecret } = terminal.credentials;
    expect(clientSecret).toBe('secret-genere');
    expect(await terminals.get(root, terminal.id)).not.toHaveProperty('credentials');
    expect((await terminals.setActive(root, terminal.id, false)).isActive).toBe(false);
    expect(clients.get(clientId)).toBe(false);
    expect(disconnected).toContain(`terminal:${terminal.id}`);
  });

  it('supprime le client Keycloak si le centre n’existe pas', async () => {
    const before = clients.size;
    const orphan = { code: upper('BORNE'), centerId: randomUUID() };
    await expect(terminals.create(root, orphan)).rejects.toThrow();
    expect(clients.size).toBe(before);
  });

  it('laisse un technicien gérer maintenance et périphériques', async () => {
    const terminal = await newTerminal();
    const technician = staffActor('technician');
    const maintained = await terminals.setMaintenance(technician, terminal.id, true);
    expect(maintained.status).toBe('MAINTENANCE');
    expect(emitted.at(-1)).toEqual({
      rooms: [`terminal:${terminal.id}`],
      event: 'terminal.changed',
      payload: { inMaintenance: true },
    });
    const input = { type: 'SCANNER', label: 'Scanner' } as const;
    const scanner = await terminals.addPeripheral(technician, terminal.id, input);
    expect((await terminals.get(technician, terminal.id)).peripherals).toEqual([scanner]);
    // Un périphérique ne se supprime que depuis sa propre borne.
    const other = await newTerminal();
    await expect(terminals.removePeripheral(root, other.id, scanner.id)).rejects.toThrow();
    await terminals.removePeripheral(technician, terminal.id, scanner.id);
    expect((await terminals.setMaintenance(technician, terminal.id, false)).status).toBe('OFFLINE');
  });
});

describe('catalogue', () => {
  const input = (administrationId: string, extra: object = {}) =>
    createServiceSchema.parse({
      administrationId,
      code: lower('service'),
      category: 'etat-civil',
      name: { fr: 'Extrait de naissance', en: 'Birth certificate' },
      requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true }],
      ...extra,
    });

  it('crée un service inactif avec sa file, invisible sur la borne avant activation', async () => {
    const { id } = await newAdministration();
    const agency = staffActor('agency_admin', id);
    const service = await catalog.createService(agency, input(id));
    expect(await owner.queue.count({ where: { serviceId: service.id } })).toBe(1);

    const terminal = {
      requestId: null,
      principal: { kind: 'terminal', terminalId: randomUUID(), centerId: randomUUID() },
    } as const;
    const search = async (query: object) => {
      const found = await catalog.search(terminal, searchCatalogSchema.parse(query));
      return found.find((item) => item.id === service.id);
    };
    expect(await search({})).toBeUndefined();
    await catalog.updateService(agency, service.id, { isActive: true, feeAmount: 500 });

    expect(await search({ language: 'en' })).toMatchObject({
      name: 'Birth certificate',
      feeAmount: 500,
      requiredDocuments: [{ code: 'cni', label: 'Pièce d’identité', mandatory: true }],
    });
    // Repli en français, et recherche sans accent ni casse, toutes langues confondues.
    expect((await search({ language: 'wo', q: 'EXTRÀIT birth' }))?.name).toBe(
      'Extrait de naissance',
    );
    expect(await search({ q: 'passeport' })).toBeUndefined();

    await catalog.updateAdministration(root, id, { isActive: false });
    expect(await search({})).toBeUndefined();
  });

  it('refuse à un agency_admin les services et administrations des autres', async () => {
    const [a, b] = [await newAdministration(), await newAdministration()];
    const agency = staffActor('agency_admin', a.id);
    const foreign = await catalog.createService(root, input(b.id));
    await expect(catalog.createService(agency, input(b.id))).rejects.toThrow('introuvable');
    await expect(catalog.getService(agency, foreign.id)).rejects.toThrow('introuvable');
    await expect(catalog.updateService(agency, foreign.id, { feeAmount: 1 })).rejects.toThrow();
    await expect(
      catalog.createAdministration(agency, { code: upper('X'), name: 'X' }),
    ).rejects.toThrow();
    const visible = await catalog.listAdministrations(agency, page);
    expect(visible.items.map((item) => item.id)).toEqual([a.id]);
  });

  it('parcourt les pages sans doublon ni oubli', async () => {
    const { id } = await newAdministration();
    const agency = staffActor('agency_admin', id);
    const created: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      created.push((await catalog.createService(agency, input(id))).id);
    }
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const current = await catalog.listServices(agency, { limit: 2, ...(cursor && { cursor }) });
      seen.push(...current.items.map((item) => item.id));
      cursor = current.nextCursor;
    } while (cursor);
    expect(seen).toEqual(created);
  });
});

it('répond selon le contrat lu par le back-office', async () => {
  /** Ce que reçoit vraiment un écran : du JSON. */
  const received = async (answer: unknown): Promise<unknown> =>
    JSON.parse(JSON.stringify(await answer));
  const templates = new TemplatesService(db, audit);
  const authorizations = new AuthorizationsService(db, audit);
  const { id: administrationId } = await newAdministration();
  const agency = staffActor('agency_admin', administrationId);
  const all = { limit: 100 };

  pageOf(administrationSchema).parse(await received(catalog.listAdministrations(agency, all)));
  const service = serviceSchema.parse(
    await received(
      catalog.createService(
        agency,
        createServiceSchema.parse({
          administrationId,
          code: lower('service'),
          category: 'etat-civil',
          name: { fr: 'Acte' },
        }),
      ),
    ),
  );
  pageOf(serviceSchema).parse(await received(catalog.listServices(agency, all)));

  const center = centerSchema.parse(
    await received(
      terminals.createCenter(root, { code: upper('CTR'), name: 'Centre', city: 'Bargny' }),
    ),
  );
  createdTerminalSchema.parse(
    await received(terminals.create(root, { code: upper('BORNE'), centerId: center.id })),
  );
  const machines = await received(terminals.list(root, { ...all, centerId: center.id }));
  expect(pageOf(terminalSchema).parse(machines).items).toHaveLength(1);

  const [first, second] = [
    createdStaffSchema.parse(await received(staff.create(agency, newStaff(['operator'])))),
    createdStaffSchema.parse(await received(staff.create(agency, newStaff(['operator'])))),
  ];
  pageOf(staffSchema).parse(await received(staff.list(agency, all)));
  staffDetailSchema.parse(await received(staff.get(agency, first.id)));
  for (const { id: userId } of [first, second])
    await authorizations.grant(agency, { userId, serviceId: service.id });
  const granted = await received(authorizations.list(agency, { userId: second.id }));
  expect(authorizationsSchema.parse(granted).map(({ userId }) => userId)).toEqual([second.id]);

  const name = { fr: 'Demande' };
  const { id } = await templates.create(agency, {
    serviceId: service.id,
    code: lower('formulaire'),
    name,
  });
  const definition = formDefinitionSchema.parse({
    sections: [
      { key: 's', title: name, fields: [{ key: 'nom', type: 'text', label: { fr: 'Nom' } }] },
    ],
  });
  // Trois versions : une remplacée, une en service et un brouillon.
  for (let round = 0; round < 2; round++) {
    savedVersionSchema.parse(await received(templates.saveDraft(agency, id, definition)));
    savedVersionSchema.parse(await received(templates.publish(agency, id)));
  }
  await templates.saveDraft(agency, id, definition);
  const [listed] = pageOf(formTemplateSchema).parse(
    await received(templates.list(agency, { ...all, serviceId: service.id })),
  ).items;
  const states = (item: typeof listed) =>
    item?.versions.map(({ version, status }) => [version, status]);
  expect(states(listed)).toEqual([
    [3, 'DRAFT'],
    [2, 'PUBLISHED'],
  ]);
  expect(formTemplateSchema.parse(await received(templates.get(agency, id))).versions).toHaveLength(
    3,
  );
  formVersionSchema.parse(await received(templates.version(agency, id, 3)));
});
