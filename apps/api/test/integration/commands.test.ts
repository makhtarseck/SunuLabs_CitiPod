import {
  commandsSchema,
  currentFormSchema,
  formChoicesSchema,
  formDefinitionSchema,
  peripheralsSchema,
} from '@citipod/shared';
import type { Actor } from '../../src/auth/principal.js';
import { Attachments } from '../../src/modules/cases/attachments.service.js';
import { SessionCases } from '../../src/modules/cases/session-cases.service.js';
import { CommandsService } from '../../src/modules/commands/commands.service.js';
import { SessionForms } from '../../src/modules/forms/session-forms.service.js';
import { TemplatesService } from '../../src/modules/forms/templates.service.js';
import {
  audit,
  close,
  connected,
  db,
  emitted,
  engine,
  files,
  newOperator,
  newTerminal,
  owner,
  realtime,
  reset,
  sessions,
  storage,
} from './session-harness.js';
import { lower, staffActor } from './support.js';

const forms = new SessionForms(db, engine, audit, realtime);
const templates = new TemplatesService(db, audit);
const attachments = new Attachments(db, storage, forms, audit);
const cases = new SessionCases(db, engine, forms, audit, storage);
const commands = new CommandsService(db, engine, forms, attachments, cases, audit, realtime);
const root = staffActor('super_admin');

beforeEach(reset);
afterAll(close);

const label = { fr: 'Libellé' };
const definition = formDefinitionSchema.parse({
  sections: [
    {
      key: 'main',
      title: label,
      fields: [
        { key: 'name', type: 'text', label },
        { key: 'portrait', type: 'photo', label, required: true },
      ],
    },
  ],
});
const pdf = Buffer.from('%PDF-1.7 numérisation');
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
const cni = { kind: 'SUPPORTING', code: 'cni' } as const;
const portrait = { kind: 'FIELD', code: 'portrait' } as const;

const agentOf = (terminalId: string): Actor => ({
  requestId: null,
  principal: { kind: 'agent', terminalId, centerId: '' },
});
/** L'agent est là, avec trois périphériques en état de marche. */
async function plugged(terminalId: string) {
  const agent = agentOf(terminalId);
  await owner.terminal.update({ where: { id: terminalId }, data: { agentSeenAt: new Date() } });
  await commands.report(agent, {
    peripherals: [
      { type: 'SCANNER', label: 'scanner', status: 'READY' },
      { type: 'CAMERA', label: 'camera', status: 'READY' },
      { type: 'PRINTER', label: 'imprimante', status: 'READY' },
    ],
  });
  const devices = await owner.peripheral.findMany({ where: { terminalId } });
  const id = (type: string) => devices.find((item) => item.type === type)!.id;
  return { agent, scanner: id('SCANNER'), camera: id('CAMERA'), printer: id('PRINTER') };
}

/** Formulaire ouvert, pièce d'identité exigée, agent connecté. */
async function ready() {
  const call = await connected();
  await owner.service.update({
    where: { id: call.service.id },
    data: { requiredDocuments: [{ code: 'cni', label, mandatory: true }] },
  });
  const template = await templates.create(root, {
    serviceId: call.service.id,
    code: lower('f'),
    name: label,
  });
  await templates.saveDraft(root, template.id, definition);
  await templates.publish(root, template.id);
  await forms.open(call.operator, template.id);
  return { ...call, ...(await plugged(call.terminal.id)) };
}
type Ready = Awaited<ReturnType<typeof ready>>;

const scan = (call: Ready, resolution: 150 | 200 | 300 = 200) =>
  commands.create(call.operator, {
    peripheralId: call.scanner,
    request: { operation: 'scan', parameters: { target: cni, color: true, resolution } },
  });
const print = (call: Ready) =>
  commands.create(call.operator, {
    peripheralId: call.printer,
    request: { operation: 'print', parameters: { document: 'receipt', copies: 1 } },
  });
async function start(agent: Actor, id: string) {
  await commands.claim(agent);
  await commands.progress(agent, id, { status: 'ACCEPTED' });
  await commands.progress(agent, id, { status: 'RUNNING' });
}
const statusOf = async (id: string) =>
  (await owner.deviceCommand.findUniqueOrThrow({ where: { id } })).status;
const expire = (id: string) =>
  owner.deviceCommand.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1) } });

it('déroule une démarche : numérisation, photo, dépôt, impression du récépissé', async () => {
  const call = await ready();
  const { id } = await scan(call);
  expect(emitted.at(-1)).toMatchObject({ rooms: [`agent:${call.terminal.id}`], payload: {} });
  const [received] = await commands.claim(call.agent);
  expect(received).toMatchObject({
    id,
    terminalId: call.terminal.id,
    sessionId: call.id,
    operatorId: call.operator.id,
    peripheral: { type: 'SCANNER', label: 'scanner' },
    operation: 'scan',
    parameters: { target: cni, color: true, resolution: 200 },
  });
  expect(received!.validForSeconds).toBeGreaterThan(110);
  await commands.progress(call.agent, id, { status: 'ACCEPTED' });
  await commands.progress(call.agent, id, { status: 'RUNNING' });
  await commands.result(call.agent, id, pdf);
  const steps = emitted.flatMap((item) =>
    item.event === 'command.changed' ? [(item.payload as { status: string }).status] : [],
  );
  expect(steps).toEqual(['PENDING', 'RECEIVED', 'ACCEPTED', 'RUNNING', 'COMPLETED']);

  const photo = await commands.create(call.operator, {
    peripheralId: call.camera,
    request: { operation: 'capture', parameters: { target: portrait } },
  });
  expect(photo.status).toBe('AWAITING_CONSENT');
  await commands.consent(call.terminal, photo.id, { accepted: true });
  await start(call.agent, photo.id);
  await commands.result(call.agent, photo.id, jpeg);

  await expect(print(call)).rejects.toThrow('DATA_COLLECTION');
  await forms.review(call.operator);
  await forms.requestConfirmation(call.operator);
  const { form } = await forms.view(call.terminal, 'terminal');
  await forms.confirm(call.terminal, form!.revision);
  await cases.submit(call.operator, crypto.randomUUID());
  const paper = await print(call);
  await start(call.agent, paper.id);
  const document = await commands.document(call.agent, paper.id);
  expect(document.content.subarray(0, 5).toString()).toBe('%PDF-');
  await commands.progress(call.agent, paper.id, { status: 'COMPLETED' });

  expect((await commands.list(call.terminal, 'terminal')).map((item) => item.status)).toEqual([
    'COMPLETED',
    'COMPLETED',
    'COMPLETED',
  ]);
  const trail = await owner.auditEvent.findMany({ where: { resourceId: id } });
  expect(trail.map((item) => [item.action, item.actorType])).toEqual([
    ['command.created', 'staff'],
    ['command.finished', 'agent'],
  ]);
});

describe('création', () => {
  it('exige un périphérique de cette borne, prêt, et la bonne opération', async () => {
    const call = await ready();
    const other = await plugged((await newTerminal()).id);
    await expect(scan({ ...call, scanner: other.scanner })).rejects.toThrow('introuvable');
    await expect(scan({ ...call, scanner: call.printer })).rejects.toThrow('ne permet pas');
    const wrong = { kind: 'SUPPORTING', code: 'autre' } as const;
    await expect(
      commands.create(call.operator, {
        peripheralId: call.camera,
        request: { operation: 'capture', parameters: { target: wrong } },
      }),
    ).rejects.toThrow('pas demandé');

    // Scanner débranché, puis agent absent.
    await commands.report(call.agent, { peripherals: [] });
    await expect(scan(call)).rejects.toThrow('indisponible');
    await owner.terminal.update({
      where: { id: call.terminal.id },
      data: { agentSeenAt: new Date(Date.now() - 60_000) },
    });
    await expect(scan(call)).rejects.toThrow('ne répondent pas');
    expect(await commands.peripherals(call.operator)).toMatchObject({ agentConnected: false });
  });

  it('refuse un opérateur sans session, ou dont l’habilitation vient d’être retirée', async () => {
    const call = await ready();
    const stranger = await newOperator(null, [call.service]);
    await expect(scan({ ...call, operator: stranger })).rejects.toThrow('Aucune session');
    Object.assign(call.operator.principal, { serviceIds: [] });
    await expect(scan(call)).rejects.toThrow('habilité');
  });

  it('n’accepte qu’une commande à la fois par périphérique', async () => {
    const call = await ready();
    const results = await Promise.allSettled([scan(call), scan(call), scan(call)]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    await expect(scan(call)).rejects.toThrow('déjà une commande');
    // Une commande restée sans réponse ne bloque pas le scanner.
    const [first] = await owner.deviceCommand.findMany({ where: { sessionId: call.id } });
    await expire(first!.id);
    await scan(call);
    expect(await statusOf(first!.id)).toBe('EXPIRED');
  });
});

describe('accord du citoyen avant une photo', () => {
  const shoot = (call: Ready) =>
    commands.create(call.operator, {
      peripheralId: call.camera,
      request: { operation: 'capture', parameters: { target: portrait } },
    });
  const signals = () => emitted.filter((item) => item.event === 'command.available').length;

  it('ne transmet rien à l’agent avant la réponse', async () => {
    const call = await ready();
    const { id } = await shoot(call);
    expect(signals()).toBe(0);
    expect(await commands.claim(call.agent)).toEqual([]);
    await expect(commands.progress(call.agent, id, { status: 'ACCEPTED' })).rejects.toThrow(
      'AWAITING_CONSENT',
    );
    await expect(shoot(call)).rejects.toThrow('déjà une commande');

    await commands.consent(call.terminal, id, { accepted: true });
    await commands.consent(call.terminal, id, { accepted: true });
    expect(signals()).toBe(1);
    expect((await commands.claim(call.agent)).map((item) => item.id)).toEqual([id]);
    const trail = await owner.auditEvent.findMany({ where: { resourceId: id } });
    expect(trail.map((item) => [item.action, item.actorType])).toEqual([
      ['command.created', 'staff'],
      ['command.consented', 'terminal'],
    ]);
  });

  it('un refus est définitif, et la session continue', async () => {
    const call = await ready();
    const { id } = await shoot(call);
    await commands.consent(call.terminal, id, { accepted: false });
    await expect(commands.consent(call.terminal, id, { accepted: true })).rejects.toThrow(
      'plus de réponse',
    );
    expect(await commands.claim(call.agent)).toEqual([]);
    expect((await commands.list(call.operator, 'operator'))[0]).toMatchObject({
      status: 'REFUSED',
      errorCode: 'CITIZEN_REFUSED',
    });
    await shoot(call);
  });

  it('ne vaut ni pour une autre borne, ni après le délai, ni pour un autre opérateur', async () => {
    const call = await ready();
    const { id } = await shoot(call);
    await expect(commands.consent(await newTerminal(), id, { accepted: true })).rejects.toThrow(
      'introuvable',
    );
    await expire(id);
    await expect(commands.consent(call.terminal, id, { accepted: true })).rejects.toThrow(
      'plus de réponse',
    );

    const moved = await shoot(call);
    const colleague = await newOperator(null, [call.service]);
    await sessions.setAvailability(colleague, true);
    await sessions.transferOwn(call.operator, { operatorId: colleague.id });
    await sessions.accept(colleague);
    await expect(commands.consent(call.terminal, moved.id, { accepted: true })).rejects.toThrow(
      'plus de réponse',
    );
  });
});

describe('exécution', () => {
  it('ne remet une commande qu’une fois, et seulement à sa borne', async () => {
    const call = await ready();
    const { id } = await scan(call);
    const stranger = agentOf((await newTerminal()).id);
    expect(await commands.claim(stranger)).toEqual([]);
    await expect(commands.progress(stranger, id, { status: 'ACCEPTED' })).rejects.toThrow(
      'introuvable',
    );
    const claims = await Promise.all([1, 2, 3].map(() => commands.claim(call.agent)));
    expect(claims.flat().map((item) => item.id)).toEqual([id]);
    expect(await commands.claim(call.agent)).toEqual([]);
  });

  it('ne remet pas une commande expirée, ni celle d’une session close ou transférée', async () => {
    const late = await ready();
    await expire((await scan(late)).id);
    expect(await commands.claim(late.agent)).toEqual([]);

    const closed = await ready();
    await scan(closed);
    await sessions.closeOwn(closed.operator);
    expect(await commands.claim(closed.agent)).toEqual([]);

    const moved = await ready();
    await scan(moved);
    const colleague = await newOperator(null, [moved.service]);
    await sessions.setAvailability(colleague, true);
    await sessions.transferOwn(moved.operator, { operatorId: colleague.id });
    expect(await commands.claim(moved.agent)).toEqual([]);
  });

  it('avance sans retour possible, et répéter un état est sans effet', async () => {
    const call = await ready();
    const { id } = await scan(call);
    const report = (status: 'RUNNING' | 'COMPLETED' | 'ACCEPTED' | 'FAILED') =>
      commands.progress(call.agent, id, { status });
    await expect(report('RUNNING')).rejects.toThrow('PENDING');
    await start(call.agent, id);
    await report('RUNNING');
    await expect(report('ACCEPTED')).rejects.toThrow('RUNNING');
    // Seul l'envoi du fichier termine une numérisation.
    await expect(report('COMPLETED')).rejects.toThrow('envoi du fichier');
    await commands.progress(call.agent, id, { status: 'FAILED', errorCode: 'PAPER_JAM' });
    await expect(commands.result(call.agent, id, pdf)).rejects.toThrow('pas en cours');
    expect(files.size).toBe(0);
    expect((await commands.list(call.operator, 'operator'))[0]).toMatchObject({
      status: 'FAILED',
      errorCode: 'PAPER_JAM',
    });
  });

  it('accepte un envoi répété, sans créer deux pièces', async () => {
    const call = await ready();
    const { id } = await scan(call);
    await start(call.agent, id);
    await commands.result(call.agent, id, pdf);
    await commands.result(call.agent, id, pdf);
    expect(files.size).toBe(1);
  });

  it('ne donne jamais la numérisation d’un citoyen au suivant', async () => {
    const call = await ready();
    const { id } = await scan(call);
    await start(call.agent, id);
    await sessions.closeOwn(call.operator);
    await sessions.cleaned(call.terminal);
    await sessions.start(call.terminal, { language: 'fr' });
    await sessions.enqueue(call.terminal, { serviceId: call.service.id });
    await sessions.accept(call.operator);
    const [template] = await forms.available(call.operator);
    await forms.open(call.operator, template!.id);
    await expect(commands.result(call.agent, id, pdf)).rejects.toThrow('session a changé');
    expect(files.size).toBe(0);
  });

  it('refuse un fichier qui n’est pas du type attendu', async () => {
    const call = await ready();
    const { id } = await scan(call);
    await start(call.agent, id);
    await expect(commands.result(call.agent, id, Buffer.from('<html>'))).rejects.toThrow('Formats');
    expect(await statusOf(id)).toBe('RUNNING');
  });

  it('fait expirer une commande restée sans nouvelles, et le signale', async () => {
    const call = await ready();
    const { id } = await scan(call);
    await start(call.agent, id);
    await expire(id);
    await expect(commands.result(call.agent, id, pdf)).rejects.toThrow('pas en cours');
    emitted.length = 0;
    await commands.expireAll();
    // Des commandes d'autres tests expirent aussi.
    expect(emitted.map((item) => item.payload)).toContainEqual({
      commandId: id,
      status: 'EXPIRED',
    });
  });
});

describe('photo d’une pièce', () => {
  const ask = (call: Ready) =>
    commands.create(call.operator, {
      request: { operation: 'photograph', parameters: { target: cni } },
    });

  it('est prise par le citoyen, sans l’agent, et rejoint le dossier', async () => {
    const call = await ready();
    await owner.terminal.update({ where: { id: call.terminal.id }, data: { agentSeenAt: null } });
    const { id, status } = await ask(call);
    expect(status).toBe('AWAITING_CONSENT');
    expect(await commands.claim(call.agent)).toEqual([]);
    await expect(ask(call)).rejects.toThrow('déjà demandée');
    await commands.photograph(call.terminal, id, jpeg);
    // La réponse s'est perdue : la borne renvoie la même photo.
    await commands.photograph(call.terminal, id, jpeg);
    expect(await statusOf(id)).toBe('COMPLETED');
    expect(emitted.at(-1)).toMatchObject({ payload: { commandId: id, status: 'COMPLETED' } });
    const { form } = currentFormSchema.parse(
      JSON.parse(JSON.stringify(await forms.view(call.operator, 'operator'))),
    );
    expect(form!.case.attachments).toMatchObject([{ code: 'cni', contentType: 'image/jpeg' }]);
    const trail = await owner.auditEvent.findMany({ where: { resourceId: id } });
    expect(trail.map((item) => [item.action, item.actorType])).toEqual([
      ['command.created', 'staff'],
      ['command.finished', 'terminal'],
    ]);
  });

  it('distingue un refus d’une caméra en panne, et peut être redemandée', async () => {
    const call = await ready();
    const { id } = await ask(call);
    await expect(commands.consent(call.terminal, id, { accepted: true })).rejects.toThrow(
      'sans objet',
    );
    await commands.consent(call.terminal, id, { accepted: false });
    expect(await statusOf(id)).toBe('REFUSED');
    await expect(commands.photograph(call.terminal, id, jpeg)).rejects.toThrow('plus de réponse');
    const again = await ask(call);
    const broken = { accepted: false, problem: 'CAMERA_UNAVAILABLE' } as const;
    await commands.consent(call.terminal, again.id, broken);
    expect(await statusOf(again.id)).toBe('DEVICE_UNAVAILABLE');
  });

  it('n’accepte ni un autre format, ni une autre borne, ni un envoi trop tardif', async () => {
    const call = await ready();
    const { id } = await ask(call);
    await expect(commands.photograph(call.terminal, id, pdf)).rejects.toThrow('JPEG');
    await expect(commands.photograph(await newTerminal(), id, jpeg)).rejects.toThrow('introuvable');
    await expire(id);
    await expect(commands.photograph(call.terminal, id, jpeg)).rejects.toThrow('plus de réponse');
    // Une demande restée sans réponse n'empêche pas la suivante.
    await ask(call);
  });

  it('ne sert pas à contourner l’accord pour un portrait', async () => {
    const call = await ready();
    const { id } = await commands.create(call.operator, {
      peripheralId: call.camera,
      request: { operation: 'capture', parameters: { target: portrait } },
    });
    await expect(commands.photograph(call.terminal, id, jpeg)).rejects.toThrow('introuvable');
    const problem = { accepted: false, problem: 'CAMERA_UNAVAILABLE' } as const;
    await expect(commands.consent(call.terminal, id, problem)).rejects.toThrow('sans objet');
  });
});

it('répond aux écrans dans le format partagé', async () => {
  /** Telle qu'elle arrive au navigateur. */
  const received = async (answer: Promise<unknown>): Promise<unknown> =>
    JSON.parse(JSON.stringify(await answer));
  const call = await ready();
  const before = await received(forms.view(call.terminal, 'terminal'));
  const choices = formChoicesSchema.parse(await received(forms.available(call.operator)));
  expect(choices.map(({ id }) => id)).toContain(currentFormSchema.parse(before).form?.template.id);

  const { peripherals } = peripheralsSchema.parse(
    await received(commands.peripherals(call.operator)),
  );
  expect(peripherals.find(({ operation }) => operation === 'scan')?.id).toBe(call.scanner);

  const { id } = await scan(call);
  for (const [actor, side] of [
    [call.operator, 'operator'],
    [call.terminal, 'terminal'],
  ] as const) {
    const list = commandsSchema.parse(await received(commands.list(actor, side)));
    expect(list).toMatchObject([{ id, operation: 'scan', parameters: { target: cni } }]);
  }

  await start(call.agent, id);
  await commands.result(call.agent, id, pdf);
  const after = await received(forms.view(call.operator, 'operator'));
  expect(currentFormSchema.parse(after).form?.case.attachments).toMatchObject([cni]);

  const { id: photo } = await commands.create(call.operator, {
    peripheralId: call.camera,
    request: { operation: 'capture', parameters: { target: portrait } },
  });
  await commands.consent(call.terminal, photo, { accepted: false });
  const refused = commandsSchema.parse(await received(commands.list(call.operator, 'operator')));
  expect(refused[0]).toMatchObject({ status: 'REFUSED', errorCode: 'CITIZEN_REFUSED' });
});
