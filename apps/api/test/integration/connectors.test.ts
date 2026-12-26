import {
  activitySchema,
  deliveredSchema,
  fleetSchema,
  formDefinitionSchema,
  statisticsViewSchema,
} from '@citipod/shared';
import { Logger } from '@nestjs/common';
import { Attachments } from '../../src/modules/cases/attachments.service.js';
import { CasesService } from '../../src/modules/cases/cases.service.js';
import { SessionCases } from '../../src/modules/cases/session-cases.service.js';
import { CommandsService } from '../../src/modules/commands/commands.service.js';
import {
  type Connector,
  ConnectorError,
  type Progress,
  type Submission,
} from '../../src/modules/connectors/connector.js';
import { MAX_ATTEMPTS, Transmissions } from '../../src/modules/connectors/transmissions.service.js';
import { SessionForms } from '../../src/modules/forms/session-forms.service.js';
import { TemplatesService } from '../../src/modules/forms/templates.service.js';
import {
  MonitoringService,
  statisticsSchema,
} from '../../src/modules/monitoring/monitoring.service.js';
import {
  audit,
  close,
  connected,
  db,
  engine,
  env,
  files,
  newOperator,
  newService,
  owner,
  queued,
  realtime,
  reset,
  sessions,
  storage,
} from './session-harness.js';
import { lower, staffActor } from './support.js';

/** Administration de test : on choisit sa réponse, ou sa panne. */
const agency: {
  received: { submission: Submission; contents: string[] }[];
  progress: Progress;
  error: Error | null;
  meanwhile: (() => Promise<unknown>) | null;
} = { received: [], progress: { status: 'SUBMITTED' }, error: null, meanwhile: null };
const connector: Connector = {
  name: 'simulation',
  pollMs: 0,
  async submit(submission) {
    if (agency.error) throw agency.error;
    const contents = [];
    for (const item of submission.attachments) contents.push((await item.read()).toString());
    agency.received.push({ submission, contents });
    await agency.meanwhile?.();
    return { externalReference: 'EXT-1' };
  },
  async track() {
    if (agency.error) throw agency.error;
    return agency.progress;
  },
};

const forms = new SessionForms(db, engine, audit, realtime);
const templates = new TemplatesService(db, audit);
const attachments = new Attachments(db, storage, forms, audit);
const cases = new SessionCases(db, engine, forms, audit, storage);
const office = new CasesService(db, attachments, audit, storage);
const commands = new CommandsService(db, engine, forms, attachments, cases, audit, realtime);
const worker = new Transmissions(db, storage, audit, [connector]);
const unused = undefined as never;
const monitoring = new MonitoringService(db, unused, unused, unused, unused, env);
const root = staffActor('super_admin');
const logged: unknown[] = [];

beforeAll(() => {
  const keep = (entry: unknown) => void logged.push(entry);
  Logger.overrideLogger({ log: keep, warn: keep, error: keep });
});
beforeEach(async () => {
  await reset();
  await owner.transmission.deleteMany();
  Object.assign(agency, {
    received: [],
    progress: { status: 'SUBMITTED' },
    error: null,
    meanwhile: null,
  });
});
afterAll(close);

const label = { fr: 'Libellé' };
const definition = formDefinitionSchema.parse({
  sections: [
    {
      key: 'main',
      title: label,
      fields: [
        { key: 'name', type: 'text', label, required: true },
        { key: 'married', type: 'checkbox', label },
        {
          key: 'spouse',
          type: 'text',
          label,
          visibleWhen: [{ field: 'married', operator: 'equals', value: true }],
        },
      ],
    },
  ],
});
const pdf = (text: string) => Buffer.from(`%PDF-1.7 ${text}`);

/** Dossier déposé, dans une administration reliée ou non. */
async function submitted({ connected: linked = true, validationRequired = false } = {}) {
  const call = await connected();
  const { administrationId } = call.service;
  await owner.administration.update({
    where: { id: administrationId },
    data: { connector: linked ? 'simulation' : null },
  });
  await owner.service.update({
    where: { id: call.service.id },
    data: { validationRequired, requiredDocuments: [{ code: 'cni', label, mandatory: true }] },
  });
  const template = await templates.create(root, {
    serviceId: call.service.id,
    code: lower('f'),
    name: label,
  });
  await templates.saveDraft(root, template.id, definition);
  await templates.publish(root, template.id);
  const opened = await forms.open(call.operator, template.id);
  const write = (field: string, value: unknown, baseRevision = 0) =>
    forms.write(call.terminal, 'terminal', [{ field, value, baseRevision }]);
  await write('name', 'Awa Ndiaye');
  await write('married', true);
  await write('spouse', 'Modou');
  await write('married', false, 1);
  await attachments.put(call.terminal, { kind: 'SUPPORTING', code: 'cni' }, pdf('cni'));
  await forms.review(call.operator);
  await forms.requestConfirmation(call.operator);
  const { form } = await forms.view(call.terminal, 'terminal');
  await forms.confirm(call.terminal, form!.revision);
  await cases.submit(call.operator, crypto.randomUUID());
  const found = await owner.case.findUniqueOrThrow({
    where: { reference: opened.form.case.reference },
  });
  return {
    ...call,
    caseId: found.id,
    reference: found.reference,
    admin: staffActor('agency_admin', administrationId),
  };
}
const stateOf = async (id: string) =>
  owner.case.findUniqueOrThrow({
    where: { id },
    include: { transmission: true, attachments: true },
  });
const due = (caseId: string) =>
  owner.transmission.update({ where: { caseId }, data: { nextAttemptAt: new Date(0) } });
const step = async (caseId: string) => {
  await due(caseId);
  await worker.run();
};
/** Document délivré par l'administration de test. */
const delivery = (...codes: string[]): Progress => ({
  status: 'DOCUMENT_AVAILABLE',
  documents: codes.map((code) => ({ code, read: async () => pdf(code) })),
});

describe('transmission', () => {
  it('envoie le dossier, suit son statut et reçoit le document délivré', async () => {
    const { caseId, reference, service } = await submitted();
    await worker.run();
    const [{ submission, contents }] = agency.received as [(typeof agency.received)[number]];
    expect(submission).toMatchObject({
      reference,
      service: service.code,
      // La réponse masquée n'est pas transmise.
      fields: { name: 'Awa Ndiaye', married: false },
    });
    expect(submission.fields).not.toHaveProperty('spouse');
    expect(contents).toEqual(['%PDF-1.7 cni']);
    expect(await stateOf(caseId)).toMatchObject({
      status: 'SUBMITTED',
      externalReference: 'EXT-1',
      transmission: { status: 'SENT' },
    });

    agency.progress = { status: 'IN_PROGRESS' };
    await step(caseId);
    expect(await stateOf(caseId)).toMatchObject({ status: 'IN_PROGRESS' });

    // L'approbation, passée entre deux consultations, n'est pas perdue pour autant.
    agency.progress = delivery('acte');
    await step(caseId);
    const done = await stateOf(caseId);
    expect(done).toMatchObject({
      status: 'DOCUMENT_AVAILABLE',
      transmission: { status: 'DONE' },
    });
    expect(done.attachments.map((item) => [item.kind, item.code])).toContainEqual([
      'DELIVERED',
      'acte',
    ]);
    await step(caseId);
    expect(agency.received).toHaveLength(1);
    const events = await owner.auditEvent.findMany({ where: { resourceId: caseId } });
    expect(events.map((item) => item.action)).toContain('case.transmitted');
    expect(JSON.stringify([events, logged])).not.toMatch(/Ndiaye|Modou/);
  });

  it('attend la validation d’un responsable, et ignore une administration sans connecteur', async () => {
    const waiting = await submitted({ validationRequired: true });
    expect((await stateOf(waiting.caseId)).transmission).toBeNull();
    await office.move(waiting.admin, waiting.caseId, { status: 'SUBMITTED' });
    expect((await stateOf(waiting.caseId)).transmission).toMatchObject({ status: 'PENDING' });

    const manual = await submitted({ connected: false });
    expect((await stateOf(manual.caseId)).transmission).toBeNull();
    await office.move(manual.admin, manual.caseId, { status: 'IN_PROGRESS' });
  });

  it('réserve le suivi à l’administration tant que l’échange est en cours', async () => {
    const { admin, caseId } = await submitted();
    await expect(office.move(admin, caseId, { status: 'APPROVED' })).rejects.toThrow('suivi par');
    await expect(office.addDocument(admin, caseId, 'acte', pdf('x'))).rejects.toThrow('suivi par');
    agency.progress = { status: 'REJECTED', note: 'Pièce illisible' };
    await worker.run();
    await step(caseId);
    expect(await stateOf(caseId)).toMatchObject({
      status: 'REJECTED',
      statusNote: 'Pièce illisible',
    });
    await office.move(admin, caseId, { status: 'CLOSED' });
  });

  it('réessaie pendant une panne, puis demande une intervention', async () => {
    const { admin, caseId } = await submitted();
    agency.error = new Error('Awa Ndiaye introuvable');
    await worker.run();
    const first = (await stateOf(caseId)).transmission!;
    expect(first).toMatchObject({ status: 'PENDING', attempts: 1, errorCode: 'UNEXPECTED' });
    expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    // Pas encore l'heure du nouvel essai.
    await worker.run();
    expect((await stateOf(caseId)).transmission).toMatchObject({ attempts: 1 });
    expect(JSON.stringify(logged)).not.toContain('Ndiaye');

    for (let n = 1; n < MAX_ATTEMPTS; n += 1) await step(caseId);
    expect((await stateOf(caseId)).transmission).toMatchObject({ status: 'FAILED' });
    const { items } = await office.list(admin, { limit: 50, transmission: 'FAILED' });
    expect(items.map((item) => item.id)).toEqual([caseId]);

    agency.error = null;
    await office.retryTransmission(admin, caseId);
    await worker.run();
    expect((await stateOf(caseId)).transmission).toMatchObject({ status: 'SENT', attempts: 0 });
    await expect(office.retryTransmission(admin, caseId)).rejects.toThrow('Aucun envoi');
    const stranger = staffActor('agency_admin', (await newService('SHARED')).administrationId);
    await expect(office.retryTransmission(stranger, caseId)).rejects.toThrow('introuvable');
  });

  it('s’arrête aussitôt sur un refus définitif, ou un statut incohérent', async () => {
    const refused = await submitted();
    agency.error = new ConnectorError('INVALID_CASE', true);
    await worker.run();
    expect((await stateOf(refused.caseId)).transmission).toMatchObject({
      status: 'FAILED',
      attempts: 1,
      errorCode: 'INVALID_CASE',
    });

    agency.error = null;
    const { caseId } = await submitted();
    await worker.run();
    agency.progress = { status: 'APPROVED' };
    await step(caseId);
    agency.progress = { status: 'IN_PROGRESS' };
    await step(caseId);
    expect(await stateOf(caseId)).toMatchObject({
      status: 'APPROVED',
      transmission: { status: 'FAILED', errorCode: 'INCOHERENT_STATUS' },
    });
  });

  it('n’enregistre ni un document absent, ni un fichier d’un autre type', async () => {
    const { caseId } = await submitted();
    await worker.run();
    const before = files.size;
    agency.progress = { status: 'DOCUMENT_AVAILABLE' };
    await step(caseId);
    expect((await stateOf(caseId)).transmission).toMatchObject({ errorCode: 'MISSING_DOCUMENT' });
    agency.progress = {
      status: 'DOCUMENT_AVAILABLE',
      documents: [
        { code: 'acte', read: async () => pdf('acte') },
        { code: 'page', read: async () => Buffer.from('<html>') },
      ],
    };
    await step(caseId);
    expect(await stateOf(caseId)).toMatchObject({ status: 'SUBMITTED' });
    expect(files.size).toBe(before);
  });

  it('n’envoie pas deux fois un dossier, même avec plusieurs workers', async () => {
    await submitted();
    const second = new Transmissions(db, storage, audit, [connector]);
    await Promise.all([worker.run(), second.run(), worker.run()]);
    expect(agency.received).toHaveLength(1);
  });

  it('ignore le résultat d’un worker dont la réservation a expiré', async () => {
    const { caseId } = await submitted();
    agency.meanwhile = () => due(caseId);
    await worker.run();
    expect(await stateOf(caseId)).toMatchObject({
      externalReference: null,
      transmission: { status: 'PENDING', attempts: 0 },
    });
  });
});

describe('remise des documents', () => {
  /** Dossier traité sans connecteur, dont le document est prêt. */
  async function available() {
    const call = await submitted({ connected: false });
    await expect(office.addDocument(call.admin, call.caseId, 'acte', pdf('acte'))).rejects.toThrow(
      'approuvé',
    );
    await office.move(call.admin, call.caseId, { status: 'APPROVED' });
    await expect(
      office.addDocument(call.admin, call.caseId, 'acte', Buffer.from('<html>')),
    ).rejects.toMatchObject({ status: 415 });
    const count = files.size;
    await office.addDocument(call.admin, call.caseId, 'acte', pdf('brouillon'));
    const { status } = await office.addDocument(call.admin, call.caseId, 'acte', pdf('acte'));
    expect(status).toBe('DOCUMENT_AVAILABLE');
    expect(files.size).toBe(count + 1);
    return call;
  }

  it('attend que l’opérateur ouvre la remise, et se referme avec la session', async () => {
    const call = await available();
    await sessions.closeOwn(call.operator);
    await sessions.cleaned(call.terminal);
    // Le citoyen revient, avec sa seule référence.
    await sessions.start(call.terminal, { language: 'fr' });
    await sessions.enqueue(call.terminal, { serviceId: call.service.id });
    await sessions.accept(call.operator);
    expect(await cases.documents(call.terminal, 'terminal')).toEqual([]);

    const { documents } = await cases.deliver(call.operator, call.reference);
    expect(documents.map((item) => item.code)).toEqual(['acte']);
    const { id } = documents[0]!;
    const shown: unknown = JSON.parse(
      JSON.stringify(await cases.documents(call.operator, 'operator')),
    );
    expect(deliveredSchema.parse(shown).map((item) => item.id)).toEqual([id]);
    expect((await cases.document(call.terminal, id)).content).toEqual(pdf('acte'));
    const events = await owner.auditEvent.findMany({ where: { resourceId: call.caseId } });
    expect(events.map((item) => item.action)).toContain('case.delivered');

    // Une pièce déposée par le citoyen n'est pas un document délivré.
    const cni = (await stateOf(call.caseId)).attachments.find((item) => item.code === 'cni')!;
    await expect(cases.document(call.terminal, cni.id)).rejects.toThrow('introuvable');

    await sessions.closeOwn(call.operator);
    await expect(cases.document(call.terminal, id)).rejects.toThrow();
  });

  it('imprime un document remis, et seulement lui', async () => {
    const call = await available();
    const agent = {
      requestId: null,
      principal: { kind: 'agent', terminalId: call.terminal.id, centerId: '' },
    } as const;
    await owner.terminal.update({
      where: { id: call.terminal.id },
      data: { agentSeenAt: new Date() },
    });
    await commands.report(agent, {
      version: '1.2.3',
      peripherals: [{ type: 'PRINTER', label: 'imprimante', status: 'READY' }],
    });
    const { id: peripheralId, terminal } = await owner.peripheral.findFirstOrThrow({
      where: { terminalId: call.terminal.id },
      include: { terminal: true },
    });
    expect(terminal.agentVersion).toBe('1.2.3');
    const print = (attachmentId: string) =>
      commands.create(call.operator, {
        peripheralId,
        request: {
          operation: 'print',
          parameters: { document: 'delivered', attachmentId, copies: 1 },
        },
      });
    const acte = (await stateOf(call.caseId)).attachments.find((item) => item.code === 'acte')!;
    await expect(print(acte.id)).rejects.toThrow('introuvable');
    await cases.deliver(call.operator, call.reference);
    const { id } = await print(acte.id);
    await commands.claim(agent);
    await commands.progress(agent, id, { status: 'ACCEPTED' });
    await commands.progress(agent, id, { status: 'RUNNING' });
    expect((await commands.document(agent, id)).content).toEqual(pdf('acte'));
  });

  it('refuse un dossier d’un autre service, ou sans document', async () => {
    const pending = await submitted({ connected: false });
    await expect(cases.deliver(pending.operator, pending.reference)).rejects.toThrow(
      'Aucun document',
    );
    const ready = await available();
    const other = await submitted({ connected: false });
    await expect(cases.deliver(other.operator, ready.reference)).rejects.toThrow('introuvable');
  });
});

describe('supervision', () => {
  const today = statisticsSchema.parse({});

  it('compte les sessions et les dossiers, chacun dans son périmètre', async () => {
    const call = await submitted();
    await sessions.closeOwn(call.operator);
    await sessions.cleaned(call.terminal);
    // Un second citoyen renonce avant d'être reçu.
    const gone = await queued(call.service.id);
    await sessions.cancel(gone.terminal);

    const { sessions: figures, cases: byStatus } = await monitoring.statistics(call.admin, today);
    expect(figures).toMatchObject({ total: 2, assisted: 1, abandoned: 1 });
    expect(figures.averageWaitSeconds).toBeGreaterThanOrEqual(0);
    expect(figures.byDay).toHaveLength(1);
    expect(figures.byDay[0]).toMatchObject({ day: today.to, total: 2 });
    expect(figures.byService).toMatchObject([{ serviceId: call.service.id, total: 2 }]);
    expect(byStatus).toEqual([{ status: 'SUBMITTED', count: 1 }]);
    expect(await monitoring.activity(call.admin)).toMatchObject({
      sessions: [],
      cases: [{ status: 'SUBMITTED', count: 1 }],
      transmissions: [{ status: 'PENDING', count: 1, retrying: 0 }],
    });

    const received = async (answer: Promise<unknown>): Promise<unknown> =>
      JSON.parse(JSON.stringify(await answer));
    statisticsViewSchema.parse(await received(monitoring.statistics(call.admin, today)));
    activitySchema.parse(await received(monitoring.activity(call.admin)));

    const { administrationId } = await newService('SHARED');
    const empty = { sessions: { total: 0, byDay: [], averageWaitSeconds: null }, cases: [] };
    const stranger = staffActor('agency_admin', administrationId);
    expect(await monitoring.statistics(stranger, today)).toMatchObject(empty);

    // Un superviseur voit les services où il est habilité, et rien d'autre de l'administration.
    const other = await newService('SHARED', call.service.administrationId);
    const supervising = async (service: typeof other) => {
      const actor = await newOperator(administrationId, [service]);
      Object.assign(actor.principal, { roles: ['supervisor'] });
      return (await monitoring.statistics(actor, today)).sessions.total;
    };
    expect(await supervising(call.service)).toBe(2);
    expect(await supervising(other)).toBe(0);

    const all = await monitoring.statistics(root, { ...today, serviceId: call.service.id });
    expect(all.sessions.total).toBe(2);
  });

  it('signale les bornes en difficulté', async () => {
    const { terminal } = await queued((await newService('SHARED')).id);
    const find = async () =>
      (await monitoring.terminals({})).items.find((item) => item.id === terminal.id)!;
    expect(await find()).toMatchObject({ inUse: true, issues: ['AGENT_OFFLINE'] });
    await owner.terminal.update({
      where: { id: terminal.id },
      data: {
        agentSeenAt: new Date(),
        peripherals: { create: { type: 'SCANNER', label: 's', status: 'ERROR' } },
      },
    });
    expect((await find()).issues).toEqual(['PERIPHERAL']);
    fleetSchema.parse(JSON.parse(JSON.stringify(await monitoring.terminals({}))));
    const { items } = await monitoring.terminals({ issue: 'AGENT_OFFLINE' });
    expect(items.some((item) => item.id === terminal.id)).toBe(false);
  });
});
