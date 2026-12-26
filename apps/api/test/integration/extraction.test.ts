import {
  extractionSchema,
  type FormChanged,
  formDefinitionSchema,
  heardSchema,
} from '@citipod/shared';
import { ServiceUnavailableException } from '@nestjs/common';
import { Attachments } from '../../src/modules/cases/attachments.service.js';
import { SessionCases } from '../../src/modules/cases/session-cases.service.js';
import { AiServices, type Reading } from '../../src/modules/extraction/ai-services.service.js';
import { ExtractionEngine } from '../../src/modules/extraction/extraction-engine.service.js';
import { SessionExtraction } from '../../src/modules/extraction/session-extraction.service.js';
import { SessionForms } from '../../src/modules/forms/session-forms.service.js';
import { TemplatesService } from '../../src/modules/forms/templates.service.js';
import {
  audit,
  close,
  connected,
  db,
  emitted,
  engine,
  env,
  files,
  owner,
  realtime,
  reset,
  storage,
} from './session-harness.js';
import { lower, staffActor } from './support.js';

/** Moteurs en mémoire. `meanwhile` : ce qui arrive pendant que le moteur travaille. */
const machine: { readings: Reading[]; down: boolean; meanwhile?: () => Promise<unknown> } = {
  readings: [],
  down: false,
};
const asked: unknown[][] = [];
class FakeAi extends AiServices {
  private async work(...request: unknown[]) {
    asked.push(request);
    if (machine.down) throw new ServiceUnavailableException();
    await machine.meanwhile?.();
    return { simulated: true, readings: machine.readings, text: 'entendu' };
  }
  override readDocument(_content: Buffer, contentType: string, documentType: string) {
    return this.work(contentType, documentType);
  }
  override understand(_audio: Buffer, _type: string, language: string, question?: object) {
    return this.work(language, question);
  }
  override async speak(text: string, language: string) {
    return Buffer.from(`${language}:${text}`);
  }
}

const forms = new SessionForms(db, engine, audit, realtime);
const templates = new TemplatesService(db, audit);
const attachments = new Attachments(db, storage, forms, audit);
const cases = new SessionCases(db, engine, forms, audit, storage);
const extraction = new SessionExtraction(
  db,
  forms,
  attachments,
  new ExtractionEngine(forms),
  new FakeAi(env),
  audit,
);
const root = staffActor('super_admin');

beforeEach(async () => {
  await reset();
  Object.assign(machine, { readings: [], down: false, meanwhile: undefined });
  asked.length = 0;
});
afterAll(close);

const label = { fr: 'Libellé' };
const from = (name: string, ...sources: string[]) => ({
  label,
  prefill: sources.map((source) => ({ source, name })),
});
const definition = formDefinitionSchema.parse({
  sections: [
    {
      key: 'main',
      title: label,
      fields: [
        {
          key: 'name',
          type: 'text',
          required: true,
          rules: { format: 'letters' },
          voicePrompt: { fr: 'Votre nom ?', en: 'Your name?' },
          ...from('lastName', 'IDENTITY_DOCUMENT', 'VOICE'),
        },
        {
          key: 'born',
          type: 'date',
          rules: { notFuture: true },
          ...from('birthDate', 'IDENTITY_DOCUMENT', 'VOICE'),
        },
        {
          key: 'place',
          type: 'text',
          visibleWhen: [{ field: 'born', operator: 'filled' }],
          ...from('birthPlace', 'IDENTITY_DOCUMENT'),
        },
        { key: 'number', type: 'idReference', ...from('documentNumber', 'DOCUMENT_EXTRACTION') },
        { key: 'copies', type: 'number', label, defaultValue: 1 },
        { key: 'agree', type: 'confirmation', ...from('agree', 'VOICE') },
      ],
    },
  ],
});
const reading = (name: string, value: string, confidence = 0.9): Reading => ({
  name,
  value,
  confidence,
});
const IDENTITY = [
  reading('lastName', 'Ndiaye', 0.97),
  reading('birthDate', '1990-02-03', 0.5),
  reading('birthPlace', 'Thiès'),
];
const ogg = Buffer.from('OggS parole');

/** Appel en cours, formulaire ouvert, pièce d'identité déposée. */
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
  const { form } = await forms.open(call.operator, template.id);
  await attachments.put(
    call.terminal,
    { kind: 'SUPPORTING', code: 'cni' },
    Buffer.from('%PDF-1.7 cni'),
  );
  const { id: attachmentId } = await owner.attachment.findFirstOrThrow({
    where: { case: { sessionId: call.id } },
  });
  return { ...call, template, formId: form.id, attachmentId };
}
type Ready = Awaited<ReturnType<typeof ready>>;
const read = ({ operator, attachmentId }: Ready, documentType: 'PASSPORT' | 'OTHER' = 'PASSPORT') =>
  extraction.readDocument(operator, { attachmentId, documentType });
const view = async (call: Ready) => (await forms.view(call.operator, 'operator')).form!;
const type = (call: Ready, field: string, value: unknown, baseRevision = 0) =>
  forms.write(call.terminal, 'terminal', [{ field, value, baseRevision }]);

it('préremplit le formulaire, puis exige une confirmation humaine avant la vérification', async () => {
  const call = await ready();
  machine.readings = [...IDENTITY, reading('nationality', 'Sénégalaise')];
  const { form, results, simulated } = await read(call);
  expect(asked).toEqual([['application/pdf', 'PASSPORT']]);
  expect(simulated).toBe(true);
  expect(results).toEqual([
    { name: 'lastName', field: 'name', outcome: 'FILLED' },
    { name: 'birthDate', field: 'born', outcome: 'FILLED' },
    // Affiché seulement parce que la date vient d'être remplie.
    { name: 'birthPlace', field: 'place', outcome: 'FILLED' },
    { name: 'nationality', field: null, outcome: 'UNMATCHED' },
  ]);
  expect(form.values).toMatchObject({
    name: {
      value: 'Ndiaye',
      source: 'IDENTITY_DOCUMENT',
      confidence: 0.97,
      validationStatus: 'PENDING',
      uncertain: false,
    },
    born: { value: '1990-02-03', confidence: 0.5, uncertain: true },
  });
  expect(form.unconfirmed).toEqual(['name', 'born', 'place']);
  const message = emitted.findLast((item) => item.event === 'form.changed')!.payload as FormChanged;
  expect(message.values.born).toMatchObject({ validationStatus: 'PENDING', uncertain: true });

  await expect(forms.review(call.operator)).rejects.toMatchObject({
    response: { missing: [], unconfirmed: ['name', 'born', 'place'] },
  });

  // Le citoyen confirme deux valeurs, corrige la troisième.
  await forms.validate(call.terminal, 'terminal', [
    { field: 'name', revision: 1 },
    { field: 'place', revision: 1 },
  ]);
  await type(call, 'born', '1990-03-02', 1);
  const done = await view(call);
  expect(done.unconfirmed).toEqual([]);
  expect(done.values).toMatchObject({
    name: { source: 'IDENTITY_DOCUMENT', confidence: 0.97, validationStatus: 'CONFIRMED' },
    born: { source: 'CITIZEN', confidence: null, validationStatus: 'CORRECTED' },
  });
  await forms.review(call.operator);

  const history = await forms.history(call.operator);
  expect(
    history.filter((item) => item.field === 'born').map((item) => [item.value, item.source]),
  ).toEqual([
    ['1990-03-02', 'CITIZEN'],
    ['1990-02-03', 'IDENTITY_DOCUMENT'],
  ]);
  const traces = await owner.auditEvent.findMany({ where: { resourceId: call.formId } });
  expect(traces.map((item) => item.action)).toEqual(
    expect.arrayContaining(['form.extracted', 'form.values_validated']),
  );
  expect(JSON.stringify(traces)).not.toMatch(/Ndiaye|1990/);
});

it('répond aux écrans dans le format partagé', async () => {
  const received = async (answer: Promise<unknown>): Promise<unknown> =>
    JSON.parse(JSON.stringify(await answer));
  const call = await ready();
  machine.readings = IDENTITY;
  const { form, results } = extractionSchema.parse(await received(read(call)));
  expect(form.values['born']).toMatchObject({ validationStatus: 'PENDING', uncertain: true });
  expect(results).toHaveLength(3);
  await extraction.setVoice(call.operator, true);
  machine.readings = [reading('answer', '3')];
  const heard = heardSchema.parse(await received(extraction.hear(call.terminal, ogg, 'copies')));
  expect(heard).toMatchObject({ text: 'entendu', form: { voiceEnabled: true } });
  expect(heard.form.values['copies']).toMatchObject({ value: 3, source: 'VOICE' });
});

it('n’écrase jamais une saisie humaine, et montre ce qui a été lu', async () => {
  const call = await ready();
  await type(call, 'name', 'Diop');
  machine.readings = IDENTITY;
  const { form, results } = await read(call);
  expect(results[0]).toEqual({
    name: 'lastName',
    field: 'name',
    outcome: 'KEPT',
    proposed: 'Ndiaye',
  });
  expect(form.values.name).toMatchObject({ value: 'Diop', source: 'CITIZEN' });

  // Une meilleure lecture remplace une lecture que personne n'a encore confirmée.
  machine.readings = [reading('birthDate', '1990-02-04', 0.99)];
  expect((await read(call)).form.values.born).toMatchObject({ value: '1990-02-04', revision: 2 });
  // La même lecture ne change rien.
  expect((await read(call)).form.values.born).toMatchObject({ revision: 2 });
});

it('soumet les valeurs lues aux règles des champs', async () => {
  const call = await ready();
  machine.readings = [
    reading('lastName', 'N0iaye'),
    reading('birthDate', '2999-01-01'),
    reading('birthPlace', 'Thiès'),
  ];
  const { form, results } = await read(call);
  expect(results.map((item) => [item.outcome, item.code])).toEqual([
    ['INVALID', 'format'],
    ['INVALID', 'future'],
    ['HIDDEN', undefined],
  ]);
  expect(form.unconfirmed).toEqual([]);
});

it('distingue une pièce d’identité d’un autre justificatif', async () => {
  const call = await ready();
  machine.readings = [reading('lastName', 'Ndiaye'), reading('documentNumber', 'ab 12345')];
  const { results, form } = await read(call, 'OTHER');
  expect(results).toEqual([
    { name: 'documentNumber', field: 'number', outcome: 'FILLED' },
    { name: 'lastName', field: null, outcome: 'UNMATCHED' },
  ]);
  expect(form.values.number).toMatchObject({ value: 'AB12345', source: 'DOCUMENT_EXTRACTION' });
});

it('refuse de confirmer une valeur qui a changé, et accepte un envoi répété', async () => {
  const call = await ready();
  machine.readings = [reading('lastName', 'Ndiaye'), reading('birthDate', '1990-02-03')];
  await read(call);
  machine.readings = [reading('lastName', 'Ndiayé')];
  await read(call);
  const both = (name: number) => [
    { field: 'born', revision: 1 },
    { field: 'name', revision: name },
  ];
  await expect(forms.validate(call.operator, 'operator', both(1))).rejects.toMatchObject({
    response: { conflicts: [{ field: 'name', value: 'Ndiayé', revision: 2 }] },
  });
  // Tout ou rien.
  expect((await view(call)).unconfirmed).toEqual(['name', 'born']);
  await forms.validate(call.operator, 'operator', both(2));
  const { revision } = await view(call);
  await forms.validate(call.operator, 'operator', both(2));
  expect((await view(call)).revision).toBe(revision);
  await expect(
    forms.validate(call.operator, 'operator', [{ field: 'inconnu', revision: 1 }]),
  ).rejects.toMatchObject({ status: 409 });
});

it('une valeur rejetée reste vide, et compte de nouveau comme manquante', async () => {
  const call = await ready();
  machine.readings = [reading('lastName', 'Ndiaye')];
  await read(call);
  const { form } = await type(call, 'name', null, 1);
  expect(form.values.name).toMatchObject({ value: null, validationStatus: 'REJECTED' });
  expect(form).toMatchObject({ missing: ['name'], unconfirmed: [] });
});

it('n’écrit rien si la pièce a été retirée pendant la lecture', async () => {
  const call = await ready();
  machine.readings = IDENTITY;
  machine.meanwhile = () => attachments.remove(call.operator, 'operator', call.attachmentId);
  await expect(read(call)).rejects.toMatchObject({ status: 404 });
  expect((await view(call)).unconfirmed).toEqual([]);
});

it('laisse la saisie manuelle continuer quand un moteur est arrêté', async () => {
  const call = await ready();
  machine.down = true;
  await expect(read(call)).rejects.toMatchObject({ status: 503 });
  await type(call, 'name', 'Diop');
  await forms.review(call.operator);
});

describe('voix', () => {
  it('reste coupée tant que l’opérateur ne l’active pas', async () => {
    const call = await ready();
    await expect(extraction.hear(call.terminal, ogg)).rejects.toThrow('activée');
    await extraction.setVoice(call.operator, true);
    expect((await view(call)).voiceEnabled).toBe(true);
    await expect(extraction.hear(call.terminal, Buffer.from('texte'))).rejects.toMatchObject({
      status: 415,
    });

    await forms.setHolder(call.operator, 'OPERATOR');
    await expect(extraction.hear(call.terminal, ogg)).rejects.toThrow('contrôle');
    await forms.setHolder(call.operator, 'CITIZEN');

    // Coupée pendant que le moteur écoutait : le résultat est jeté.
    machine.readings = IDENTITY;
    machine.meanwhile = () => extraction.setVoice(call.operator, false);
    await expect(extraction.hear(call.terminal, ogg)).rejects.toThrow('activée');
    expect((await view(call)).unconfirmed).toEqual([]);

    // Elle ne survit pas à une nouvelle ouverture, par exemple après un transfert.
    machine.meanwhile = undefined;
    await extraction.setVoice(call.operator, true);
    await forms.open(call.operator, call.template.id);
    expect((await view(call)).voiceEnabled).toBe(false);
  });

  it('remplit plusieurs champs d’une seule phrase, sans jamais confirmer à la place du citoyen', async () => {
    const call = await ready();
    await extraction.setVoice(call.operator, true);
    machine.readings = [...IDENTITY, reading('agree', 'true')];
    const before = files.size;
    const { text, results, form } = await extraction.hear(call.terminal, ogg);
    expect(asked).toEqual([['fr', undefined]]);
    expect(text).toBe('entendu');
    expect(results.map((item) => [item.name, item.outcome])).toEqual([
      ['lastName', 'FILLED'],
      ['birthDate', 'FILLED'],
      ['agree', 'INVALID'],
      ['birthPlace', 'UNMATCHED'],
    ]);
    expect(form.values.name).toMatchObject({ source: 'VOICE', validationStatus: 'PENDING' });
    expect(files.size).toBe(before);
  });

  it('en mode dirigé, la réponse remplace la valeur du champ demandé', async () => {
    const call = await ready();
    await extraction.setVoice(call.operator, true);
    await type(call, 'name', 'Diop');
    machine.readings = [reading('answer', 'Ndiaye')];
    const { form } = await extraction.hear(call.terminal, ogg, 'name');
    expect(asked).toEqual([['fr', { type: 'text', options: [] }]]);
    expect(form.values.name).toMatchObject({ value: 'Ndiaye', validationStatus: 'PENDING' });

    await expect(extraction.hear(call.terminal, ogg, 'agree')).rejects.toMatchObject({
      status: 400,
    });
    await expect(extraction.hear(call.terminal, ogg, 'place')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('lit la question dans la langue du citoyen, ou en français à défaut', async () => {
    const call = await ready();
    const ask = async (key: string) => (await extraction.question(call.terminal, key)).toString();
    expect(await ask('name')).toBe('fr:Votre nom ?');
    await owner.session.update({ where: { id: call.id }, data: { language: 'en' } });
    expect(await ask('name')).toBe('en:Your name?');
    expect(await ask('born')).toBe('fr:Libellé');
  });
});

it('un dossier repris garde ses valeurs à confirmer, mais pas la voix', async () => {
  const call = await ready();
  machine.readings = [reading('lastName', 'Ndiaye')];
  await read(call);
  await extraction.setVoice(call.operator, true);
  await cases.save(call.operator);
  const { reference } = (await view(call)).case;
  const { form } = await cases.resume(call.operator, reference);
  expect(form).toMatchObject({ voiceEnabled: false, unconfirmed: ['name'] });
});
