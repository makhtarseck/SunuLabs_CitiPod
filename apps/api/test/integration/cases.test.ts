import {
  caseDetailSchema,
  caseListSchema,
  caseLookupSchema,
  formDefinitionSchema,
  MAX_ATTACHMENT_BYTES,
} from '@citipod/shared';
import { Attachments } from '../../src/modules/cases/attachments.service.js';
import { CaseCleaner } from '../../src/modules/cases/case-cleaner.service.js';
import { newReference, SAVED_CASE_RETENTION_MS } from '../../src/modules/cases/case-policy.js';
import { CasesService, listCasesSchema } from '../../src/modules/cases/cases.service.js';
import { SessionCases } from '../../src/modules/cases/session-cases.service.js';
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
  newService,
  newTerminal,
  outage,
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
const office = new CasesService(db, attachments, audit, storage);
const cleaner = new CaseCleaner(db, storage, audit);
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
        { key: 'name', type: 'text', label, required: true },
        { key: 'minor', type: 'checkbox', label },
        { key: 'portrait', type: 'photo', label, required: true },
        {
          key: 'guardian',
          type: 'document',
          label,
          visibleWhen: [{ field: 'minor', operator: 'equals', value: true }],
        },
      ],
    },
  ],
});
const pdf = (text = 'a') => Buffer.from(`%PDF-1.7 ${text}`);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
const cni = { kind: 'SUPPORTING', code: 'cni' } as const;
const portrait = { kind: 'FIELD', code: 'portrait' } as const;
const guardian = { kind: 'FIELD', code: 'guardian' } as const;
const change = (field: string, value: unknown, baseRevision = 0) => [
  { field, value, baseRevision },
];

type Call = Awaited<ReturnType<typeof connected>>;

/** Appel en cours, sur un service qui exige une pièce d'identité. */
async function opened(validationRequired = false) {
  const call = await connected();
  await owner.service.update({
    where: { id: call.service.id },
    data: {
      validationRequired,
      feeAmount: 500,
      requiredDocuments: [
        { code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true },
        { code: 'photo', label: { fr: 'Photo' }, mandatory: false },
      ],
    },
  });
  const template = await templates.create(root, {
    serviceId: call.service.id,
    code: lower('f'),
    name: label,
  });
  await templates.saveDraft(root, template.id, definition);
  await templates.publish(root, template.id);
  const { form } = await forms.open(call.operator, template.id);
  const { caseId } = await owner.formInstance.findUniqueOrThrow({ where: { id: form.id } });
  const agency = staffActor('agency_admin', call.service.administrationId);
  return { ...call, template, form, caseId, agency, reference: form.case.reference };
}

async function complete({ terminal }: Call) {
  await forms.write(terminal, 'terminal', change('name', 'Awa'));
  await attachments.put(terminal, cni, pdf());
  await attachments.put(terminal, portrait, jpeg);
}

async function confirmed(call: Call) {
  await complete(call);
  await forms.review(call.operator);
  await forms.requestConfirmation(call.operator);
  const { form } = await forms.view(call.terminal, 'terminal');
  await forms.confirm(call.terminal, form!.revision);
}

/** Dossier déposé. */
async function submitted(validationRequired = false) {
  const call = await opened(validationRequired);
  await confirmed(call);
  await cases.submit(call.operator, crypto.randomUUID());
  return call;
}

const stateOf = async (id: string) =>
  (await owner.session.findUniqueOrThrow({ where: { id } })).state;
const trail = async (resourceId: string) =>
  (await owner.auditEvent.findMany({ where: { resourceId }, orderBy: { id: 'asc' } })).map(
    (event) => event.action,
  );

describe('pièces', () => {
  it('dépose un justificatif et un champ photo, puis prévient les deux côtés', async () => {
    const call = await opened();
    const { form } = await attachments.put(call.terminal, cni, pdf());
    expect(form.case).toMatchObject({
      status: 'DRAFT',
      missingDocuments: [],
      attachments: [{ ...cni, contentType: 'application/pdf', sizeBytes: 10 }],
    });
    expect(form.missing).toEqual(['name', 'portrait']);
    expect(await stateOf(call.id)).toBe('DATA_COLLECTION');
    expect(emitted.filter((item) => item.event === 'form.changed')).toHaveLength(1);

    const after = (await attachments.put(call.terminal, portrait, jpeg)).form;
    const photo = after.case.attachments.find((item) => item.code === 'portrait')!;
    expect(after.values.portrait).toMatchObject({ value: photo.id, source: 'CITIZEN' });
    const read = await attachments.read(call.operator, 'operator', photo.id);
    expect(read).toMatchObject({ content: jpeg, name: 'portrait.jpg' });
    // Ni clé de stockage ni empreinte dans la réponse.
    expect(JSON.stringify(after)).not.toMatch(/storageKey|sha256/);
  });

  it('remplace une pièce sans laisser l’ancien fichier, et ignore un envoi répété', async () => {
    const { terminal } = await opened();
    await attachments.put(terminal, cni, pdf('a'));
    const [first] = [...files.keys()];
    const { form } = await attachments.put(terminal, cni, pdf('a'));
    expect([...files.keys()]).toEqual([first]);
    const { form: after } = await attachments.put(terminal, cni, pdf('b'));
    expect(after.revision).toBe(form.revision + 1);
    expect(files.size).toBe(1);
    expect(files.has(first!)).toBe(false);
  });

  it('refuse un autre format, un PDF pour une photo et une pièce non demandée', async () => {
    const { terminal } = await opened();
    await expect(attachments.put(terminal, cni, Buffer.from('<html>'))).rejects.toThrow('Formats');
    await expect(attachments.put(terminal, cni, Buffer.alloc(0))).rejects.toThrow('vide');
    await expect(attachments.put(terminal, portrait, pdf())).rejects.toThrow('JPEG, PNG');
    for (const target of [
      { ...cni, code: 'autre' },
      { ...portrait, code: 'name' },
      // Champ masqué par la réponse actuelle.
      guardian,
    ])
      await expect(attachments.put(terminal, target, pdf())).rejects.toThrow(/pas/);
    expect(files.size).toBe(0);
  });

  it('retire une pièce illisible, qui manque de nouveau', async () => {
    const call = await opened();
    await complete(call);
    const { form } = await forms.view(call.operator, 'operator');
    const id = (code: string) => form!.case.attachments.find((item) => item.code === code)!.id;
    await attachments.remove(call.operator, 'operator', id('portrait'));
    await attachments.remove(call.terminal, 'terminal', id('cni'));
    expect(files.size).toBe(0);
    await expect(forms.review(call.operator)).rejects.toMatchObject({
      response: { missing: ['portrait'], missingDocuments: ['cni'] },
    });
    await expect(attachments.read(call.operator, 'operator', id('cni'))).rejects.toThrow(
      'introuvable',
    );
  });

  it('ne garde rien d’un dépôt arrivé trop tard, et ne sert pas un fichier altéré', async () => {
    const call = await opened();
    await complete(call);
    const count = files.size;
    await forms.review(call.operator);
    await expect(attachments.put(call.terminal, cni, pdf('tard'))).rejects.toThrow('REVIEW');
    expect(files.size).toBe(count);
    for (const key of files.keys()) files.set(key, pdf('altéré'));
    const { form } = await forms.view(call.operator, 'operator');
    await expect(
      attachments.read(call.operator, 'operator', form!.case.attachments[0]!.id),
    ).rejects.toThrow('altérée');
  });

  it('n’enregistre rien si le stockage est en panne', async () => {
    const { terminal, caseId } = await opened();
    outage.storage = true;
    await expect(attachments.put(terminal, cni, pdf())).rejects.toThrow();
    expect(await owner.attachment.count({ where: { caseId } })).toBe(0);
  });

  it('garde une seule pièce pour des dépôts simultanés', async () => {
    const { terminal, caseId } = await opened();
    await Promise.all(['a', 'b', 'c'].map((text) => attachments.put(terminal, cni, pdf(text))));
    expect(await owner.attachment.count({ where: { caseId } })).toBe(1);
    expect(files.size).toBe(1);
    expect(MAX_ATTACHMENT_BYTES).toBe(10_485_760);
  });
});

describe('dépôt', () => {
  it('exige l’accord du citoyen, puis délivre un récépissé', async () => {
    const call = await opened();
    await complete(call);
    const key = crypto.randomUUID();
    await expect(cases.submit(call.operator, key)).rejects.toThrow('DATA_COLLECTION');
    await forms.review(call.operator);
    await forms.requestConfirmation(call.operator);
    await expect(cases.submit(call.operator, key)).rejects.toThrow('pas encore confirmé');
    await expect(cases.receipt(call.terminal, 'terminal')).rejects.toThrow('pas encore été déposé');
    const { form } = await forms.view(call.terminal, 'terminal');
    await forms.confirm(call.terminal, form!.revision);

    expect(await cases.submit(call.operator, key)).toMatchObject({
      reference: call.reference,
      status: 'SUBMITTED',
    });
    expect(await stateOf(call.id)).toBe('DOCUMENT_DELIVERY');
    const { receipt } = await owner.case.findUniqueOrThrow({ where: { id: call.caseId } });
    expect(receipt).toMatchObject({ documents: ['Pièce d’identité'], feeAmount: 500 });
    expect(JSON.stringify(receipt)).not.toContain('Awa');
    const file = await cases.receipt(call.terminal, 'terminal');
    expect(file.content.subarray(0, 5).toString()).toBe('%PDF-');
    expect(file.name).toBe(`recepisse-${call.reference}.pdf`);
  });

  it('ne dépose qu’une fois, même avec des envois simultanés ou répétés', async () => {
    const call = await opened();
    await confirmed(call);
    const key = crypto.randomUUID();
    const answers = await Promise.all([1, 2, 3].map(() => cases.submit(call.operator, key)));
    expect(new Set(answers.map((item) => JSON.stringify(item))).size).toBe(1);
    expect((await trail(call.caseId)).filter((item) => item === 'case.submitted')).toHaveLength(1);
    await expect(cases.submit(call.operator, crypto.randomUUID())).rejects.toThrow('déjà déposé');
    await expect(attachments.put(call.terminal, cni, pdf('x'))).rejects.toThrow('DOCUMENT');
  });

  it('refuse la clé d’un autre dossier', async () => {
    const first = await opened();
    await confirmed(first);
    const key = crypto.randomUUID();
    await cases.submit(first.operator, key);
    const second = await opened();
    await confirmed(second);
    await expect(cases.submit(second.operator, key)).rejects.toThrow('autre dossier');
    expect(await stateOf(second.id)).toBe('CITIZEN_CONFIRMATION');
  });

  it('refuse le dépôt si une pièce est devenue obligatoire entre-temps', async () => {
    const call = await opened();
    await confirmed(call);
    await owner.service.update({
      where: { id: call.service.id },
      data: { requiredDocuments: [{ code: 'photo', label: { fr: 'Photo' }, mandatory: true }] },
    });
    await expect(cases.submit(call.operator, crypto.randomUUID())).rejects.toMatchObject({
      response: { missingDocuments: ['photo'] },
    });
  });

  it('ouvre un nouveau dossier après un dépôt, sans toucher au premier', async () => {
    const call = await submitted();
    const { form } = await forms.open(call.operator, call.template.id);
    expect(form.case.reference).not.toBe(call.reference);
    expect(form.values).toEqual({});
  });
});

describe('sauvegarde et reprise', () => {
  it('reprend un dossier incomplet dans une autre session, puis le dépose', async () => {
    const first = await opened();
    await forms.write(first.terminal, 'terminal', change('name', 'Awa'));
    await attachments.put(first.terminal, cni, pdf());
    expect((await cases.save(first.operator)).form.case).toMatchObject({
      status: 'AWAITING_DOCUMENTS',
    });
    await sessions.closeOwn(first.operator);
    await sessions.cleaned(first.terminal);
    await cleaner.run();

    const terminal = await newTerminal();
    await sessions.start(terminal, { language: 'fr' });
    const { id } = await sessions.enqueue(terminal, { serviceId: first.service.id });
    await sessions.accept(first.operator);
    const typed = first.reference.toLowerCase().replaceAll('-', ' ');
    expect(await cases.lookup(first.operator, typed)).toMatchObject({
      status: 'AWAITING_DOCUMENTS',
    });
    const { form } = await cases.resume(first.operator, typed);
    expect(form).toMatchObject({ values: { name: { value: 'Awa' } }, missing: ['portrait'] });
    expect(await stateOf(id)).toBe('FORM_ACTIVE');

    await attachments.put(terminal, portrait, jpeg);
    await forms.review(first.operator);
    await forms.requestConfirmation(first.operator);
    const { form: shown } = await forms.view(terminal, 'terminal');
    await forms.confirm(terminal, shown!.revision);
    expect(await cases.submit(first.operator, crypto.randomUUID())).toMatchObject({
      reference: first.reference,
    });
    expect(await trail(first.caseId)).toEqual([
      'case.document_added',
      'case.saved',
      'case.looked_up',
      'case.resumed',
      'case.document_added',
      'case.submitted',
    ]);
  });

  it('refuse un dossier d’un autre service, ouvert ailleurs, déposé ou en brouillon', async () => {
    const other = await opened();
    await expect(cases.lookup(other.operator, other.reference)).rejects.toThrow('introuvable');
    await cases.save(other.operator);
    const done = await submitted();
    await expect(cases.resume(done.operator, other.reference)).rejects.toThrow('introuvable');
    await expect(cases.lookup(done.operator, other.reference)).rejects.toThrow('introuvable');
    await expect(cases.resume(done.operator, done.reference)).rejects.toThrow('plus être modifié');
    await owner.session.update({ where: { id: done.id }, data: { serviceId: other.service.id } });
    await expect(cases.resume(done.operator, other.reference)).rejects.toThrow('autre session');
  });

  it('supprime les brouillons abandonnés et les sauvegardes expirées, fichiers compris', async () => {
    const draft = await opened();
    await complete(draft);
    const saved = await opened();
    await complete(saved);
    await cases.save(saved.operator);
    const kept = await submitted();
    // Fichier dont la base ignore tout, laissé par un arrêt brutal.
    files.set(`cases/${draft.caseId}/orphelin`, pdf());
    for (const call of [draft, saved, kept]) await sessions.closeOwn(call.operator);
    for (const call of [draft, saved, kept]) await sessions.cleaned(call.terminal);
    const left = async () =>
      (
        await owner.case.findMany({
          where: { id: { in: [draft.caseId, saved.caseId, kept.caseId] } },
          orderBy: { id: 'asc' },
        })
      ).map((item) => item.id);

    outage.storage = true;
    await expect(cleaner.run()).rejects.toThrow();
    expect(await left()).toHaveLength(3);
    outage.storage = false;
    await cleaner.run();
    expect(await left()).toEqual([saved.caseId, kept.caseId]);

    const old = new Date(Date.now() - SAVED_CASE_RETENTION_MS - 1_000);
    await owner.case.update({ where: { id: saved.caseId }, data: { savedAt: old } });
    await cleaner.run();
    expect(await left()).toEqual([kept.caseId]);
    expect([...files.keys()].every((key) => key.startsWith(`cases/${kept.caseId}/`))).toBe(true);
    expect(files.size).toBe(2);
    expect((await trail(draft.caseId)).at(-1)).toBe('case.purged');
  });
});

describe('traitement par l’administration', () => {
  it('montre le dossier déposé, sans les réponses devenues sans objet', async () => {
    const call = await opened();
    await forms.write(call.terminal, 'terminal', change('minor', true));
    await attachments.put(call.terminal, guardian, pdf('tuteur'));
    await forms.write(call.terminal, 'terminal', change('minor', false, 1));
    await expect(office.get(call.agency, call.caseId)).rejects.toThrow('introuvable');
    await confirmed(call);
    await cases.submit(call.operator, crypto.randomUUID());

    const page = await office.list(call.agency, { limit: 50, reference: call.reference });
    expect(page.items).toMatchObject([{ id: call.caseId, status: 'SUBMITTED' }]);
    expect(JSON.stringify(page)).not.toContain('Awa');
    const found = await office.get(call.agency, call.caseId);
    expect(found.form.values).toMatchObject({ name: { value: 'Awa', source: 'CITIZEN' } });
    expect(found.form.values).not.toHaveProperty('guardian');
    // Dans l'ordre de dépôt.
    expect(found.attachments.map((item) => item.code)).toEqual(['cni', 'portrait']);
    expect(found.history.map((item) => item.action)).toContain('case.submitted');
    const file = await office.attachment(call.agency, call.caseId, found.attachments[0]!.id);
    expect(file.contentType).toBe('application/pdf');
    expect((await trail(call.caseId)).slice(-2)).toEqual(['case.viewed', 'case.document_viewed']);
  });

  it('répond au back-office dans le format partagé, avec ses filtres', async () => {
    const received = async (answer: Promise<unknown>): Promise<unknown> =>
      JSON.parse(JSON.stringify(await answer));
    const call = await submitted();
    const list = async (query: object) =>
      caseListSchema
        .parse(await received(office.list(call.agency, listCasesSchema.parse(query))))
        .items.map(({ id }) => id);
    expect(await list({ status: 'AWAITING_VALIDATION,SUBMITTED' })).toEqual([call.caseId]);
    expect(await list({ status: 'APPROVED' })).toEqual([]);
    expect(listCasesSchema.safeParse({ status: 'SUBMITTED,AUTRE' }).success).toBe(false);

    // Un second dossier de la même administration, pour l'ordre et les pages.
    const {
      id: first,
      administrationId,
      serviceId,
      submittedAt,
    } = await owner.case.findUniqueOrThrow({ where: { id: call.caseId } });
    const second = await owner.case.create({
      data: {
        administrationId,
        serviceId,
        submittedAt,
        status: 'CLOSED',
        reference: newReference(),
      },
    });
    expect(await list({})).toEqual([first, second.id]);
    expect(await list({ order: 'desc' })).toEqual([second.id, first]);
    expect(await list({ order: 'desc', limit: 1, cursor: second.id })).toEqual([first]);

    const detail = caseDetailSchema.parse(await received(office.get(call.agency, call.caseId)));
    expect(detail.requiredDocuments).toContainEqual({
      code: 'cni',
      label: { fr: 'Pièce d’identité' },
    });
    expect(detail.form.values['name']).toEqual({ value: 'Awa' });
  });

  it('cache les dossiers des autres administrations et des autres services', async () => {
    const mine = await submitted();
    const other = await newService('SHARED');
    const strangers = [
      staffActor('agency_admin', other.administrationId),
      // Superviseur mutualisé, habilité sur un autre service.
      Object.assign(staffActor('supervisor'), {}),
    ];
    Object.assign(strangers[1]!.principal, {
      administrationIds: [mine.service.administrationId],
      serviceIds: [other.id],
    });
    const { attachments: list } = await office.get(mine.agency, mine.caseId);
    for (const actor of strangers) {
      expect((await office.list(actor, { limit: 50 })).items).toEqual([]);
      await expect(office.get(actor, mine.caseId)).rejects.toThrow('introuvable');
      await expect(office.receipt(actor, mine.caseId)).rejects.toThrow('introuvable');
      await expect(office.attachment(actor, mine.caseId, list[0]!.id)).rejects.toThrow(
        'introuvable',
      );
      await expect(office.move(actor, mine.caseId, { status: 'IN_PROGRESS' })).rejects.toThrow(
        'introuvable',
      );
    }
  });

  it('attend la validation d’un responsable quand le service l’exige', async () => {
    const { agency, caseId } = await submitted(true);
    await expect(office.move(agency, caseId, { status: 'APPROVED' })).rejects.toThrow(
      'AWAITING_VALIDATION',
    );
    expect(await office.move(agency, caseId, { status: 'SUBMITTED' })).toMatchObject({
      status: 'SUBMITTED',
    });
  });

  it('suit les transitions, et transmet le motif au citoyen', async () => {
    const { agency, caseId, operator, reference } = await submitted();
    await office.move(agency, caseId, { status: 'IN_PROGRESS', externalReference: 'EC-42' });
    const reject = { status: 'REJECTED', note: 'Pièce périmée' } as const;
    const results = await Promise.allSettled([
      office.move(agency, caseId, reject),
      office.move(agency, caseId, { status: 'APPROVED' }),
    ]);
    // Deux décisions contraires en même temps : une seule passe.
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    await owner.case.update({ where: { id: caseId }, data: { status: 'IN_PROGRESS' } });
    await office.move(agency, caseId, reject);
    expect(await cases.lookup(operator, reference)).toMatchObject({
      status: 'REJECTED',
      statusNote: 'Pièce périmée',
      externalReference: 'EC-42',
    });
    const seen: unknown = JSON.parse(JSON.stringify(await cases.lookup(operator, reference)));
    expect(caseLookupSchema.parse(seen).statusNote).toBe('Pièce périmée');
    await expect(office.move(agency, caseId, { status: 'APPROVED' })).rejects.toThrow('REJECTED');
    expect(await office.move(agency, caseId, { status: 'CLOSED' })).toMatchObject({
      statusNote: null,
    });
  });
});
