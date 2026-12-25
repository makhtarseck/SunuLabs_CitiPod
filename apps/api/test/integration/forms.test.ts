import { type FormChanged, formDefinitionSchema } from '@citipod/shared';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { FormCleaner } from '../../src/modules/forms/form-cleaner.service.js';
import { type Party, SessionForms } from '../../src/modules/forms/session-forms.service.js';
import { TemplatesService } from '../../src/modules/forms/templates.service.js';
import type { RealtimeGateway } from '../../src/realtime/realtime.gateway.js';
import {
  close,
  connected,
  db,
  emitted,
  engine,
  invitations,
  newOperator,
  newService,
  owner,
  reset,
  sessions,
} from './session-harness.js';
import { lower, staffActor } from './support.js';

const audit = new AuditService();
const realtime = {
  emit: (rooms: string[], event: string, payload: object) =>
    void emitted.push({ rooms, event, payload }),
} as unknown as RealtimeGateway;
const forms = new SessionForms(db, engine, audit, realtime);
const templates = new TemplatesService(db, audit);
const cleaner = new FormCleaner(db);
const root = staffActor('super_admin');

beforeEach(reset);
afterAll(close);

const label = { fr: 'Libellé' };
const definition = (...extra: object[]) =>
  formDefinitionSchema.parse({
    sections: [
      {
        key: 'main',
        title: label,
        fields: [
          { key: 'name', type: 'text', label, required: true },
          { key: 'copies', type: 'number', label, defaultValue: 1 },
          { key: 'married', type: 'checkbox', label },
          {
            key: 'spouse',
            type: 'text',
            label,
            required: true,
            visibleWhen: [{ field: 'married', operator: 'equals', value: true }],
          },
          { key: 'agree', type: 'confirmation', label },
          { key: 'scan', type: 'document', label },
          ...extra,
        ],
      },
    ],
  });

async function published(serviceId: string, content = definition()) {
  const template = await templates.create(root, { serviceId, code: lower('f'), name: label });
  await templates.saveDraft(root, template.id, content);
  await templates.publish(root, template.id);
  return template;
}

/** Appel en cours, formulaire ouvert, contrôle au citoyen. */
async function opened() {
  const call = await connected();
  const template = await published(call.service.id);
  const { form } = await forms.open(call.operator, template.id);
  return { ...call, template, formId: form.id };
}

const change = (field: string, value: unknown, baseRevision = 0) => [
  { field, value, baseRevision },
];
const stateOf = async (id: string) =>
  (await owner.session.findUniqueOrThrow({ where: { id } })).state;
/** Contenu de l'erreur renvoyée au client. */
const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: { getResponse?: () => object }) => caught,
  );
  if (!error?.getResponse) throw new Error('erreur HTTP attendue');
  return error.getResponse();
};

describe('modèles', () => {
  it('garde un brouillon, publie, puis archive la version précédente', async () => {
    const service = await newService('SHARED');
    const agency = staffActor('agency_admin', service.administrationId);
    const { id } = await templates.create(agency, {
      serviceId: service.id,
      code: lower('f'),
      name: label,
    });
    await expect(templates.publish(agency, id)).rejects.toThrow('brouillon');
    await templates.saveDraft(agency, id, definition());
    expect((await templates.saveDraft(agency, id, definition())).version).toBe(1);
    await templates.publish(agency, id);
    const extra = { key: 'more', type: 'text', label };
    expect((await templates.saveDraft(agency, id, definition(extra))).version).toBe(2);
    await templates.publish(agency, id);
    const { versions } = await templates.get(agency, id);
    expect(versions.map(({ version, status }) => [version, status])).toEqual([
      [2, 'PUBLISHED'],
      [1, 'ARCHIVED'],
    ]);
  });

  it('ne crée qu’un brouillon pour deux enregistrements simultanés', async () => {
    const service = await newService('SHARED');
    const { id } = await templates.create(root, {
      serviceId: service.id,
      code: lower('f'),
      name: label,
    });
    await Promise.all([1, 2, 3].map(() => templates.saveDraft(root, id, definition())));
    expect((await templates.get(root, id)).versions).toHaveLength(1);
  });

  it('fige une version publiée, en base', async () => {
    const service = await newService('SHARED');
    const { id } = await published(service.id);
    await expect(
      owner.formVersion.updateMany({ where: { templateId: id }, data: { definition: {} } }),
    ).rejects.toThrow('publiée');
  });

  it('cache les modèles des autres administrations', async () => {
    const [mine, other] = [await newService('SHARED'), await newService('SHARED')];
    const { id } = await published(other.id);
    const agency = staffActor('agency_admin', mine.administrationId);
    await expect(templates.get(agency, id)).rejects.toThrow('introuvable');
    await expect(templates.saveDraft(agency, id, definition())).rejects.toThrow('introuvable');
    await expect(
      templates.create(agency, { serviceId: other.id, code: lower('f'), name: label }),
    ).rejects.toThrow('introuvable');
  });
});

describe('saisie partagée', () => {
  it('ouvre le formulaire des deux côtés, avec les valeurs par défaut', async () => {
    const { operator, terminal, id, template } = await opened();
    expect(await stateOf(id)).toBe('FORM_ACTIVE');
    expect(await forms.available(operator)).toMatchObject([{ id: template.id, version: 1 }]);
    const { form } = await forms.view(terminal, 'terminal');
    expect(form).toMatchObject({
      holder: 'CITIZEN',
      values: { copies: { value: 1, source: 'DEFAULT', revision: 1 } },
      missing: ['name'],
    });
    expect((await forms.view(operator, 'operator')).form).toEqual(form);
  });

  it('enregistre, normalise, prévient l’autre côté et garde l’historique', async () => {
    const { operator, terminal, id, formId } = await opened();
    const { form } = await forms.write(terminal, 'terminal', change('name', '  Awa '));
    expect(form.values.name).toMatchObject({ value: 'Awa', source: 'CITIZEN', revision: 1 });
    expect(await stateOf(id)).toBe('DATA_COLLECTION');
    const message = emitted.find((item) => item.event === 'form.changed')!;
    expect(message.rooms).toEqual([`terminal:${terminal.id}`, `user:${operator.id}`]);
    expect(message.payload).toEqual({
      formId,
      revision: 2,
      holder: 'CITIZEN',
      confirmed: false,
      values: { name: { value: 'Awa', source: 'CITIZEN', revision: 1 } },
    } satisfies FormChanged);

    await forms.setHolder(operator, 'OPERATOR');
    await forms.write(operator, 'operator', change('name', 'Awa Ba', 1));
    await forms.write(operator, 'operator', change('name', null, 2));
    expect(await forms.history(operator)).toMatchObject([
      { field: 'name', value: null, source: 'OPERATOR', by: 'Opérateur', revision: 3 },
      { field: 'name', value: 'Awa Ba', source: 'OPERATOR', by: 'Opérateur', revision: 2 },
      { field: 'name', value: 'Awa', source: 'CITIZEN', by: null, revision: 1 },
    ]);
  });

  it('ne laisse saisir que le détenteur du contrôle', async () => {
    const { operator, terminal } = await opened();
    await expect(forms.write(operator, 'operator', change('name', 'X'))).rejects.toThrow(
      'citoyen a le contrôle',
    );
    await forms.setHolder(operator, 'OPERATOR');
    await expect(forms.write(terminal, 'terminal', change('name', 'X'))).rejects.toThrow(
      'opérateur a le contrôle',
    );
    await forms.setHolder(operator, 'CITIZEN');
    await forms.write(terminal, 'terminal', change('name', 'X'));
  });

  it('refuse une valeur périmée, sans rien enregistrer', async () => {
    const { terminal } = await opened();
    await forms.write(terminal, 'terminal', change('name', 'Awa'));
    const stale = [...change('name', 'Autre', 0), ...change('married', true)];
    expect(await failure(forms.write(terminal, 'terminal', stale))).toMatchObject({
      conflicts: [{ field: 'name', value: 'Awa', revision: 1 }],
    });
    const { form } = await forms.view(terminal, 'terminal');
    expect(form?.values).not.toHaveProperty('married');
    // Le même envoi, répété après une coupure, n'est pas un conflit.
    const { form: same } = await forms.write(terminal, 'terminal', change('name', 'Awa', 0));
    expect(same.revision).toBe(form?.revision);
  });

  it('accepte une seule de deux saisies simultanées du même champ', async () => {
    const { terminal, formId } = await opened();
    await forms.write(terminal, 'terminal', change('married', false));
    const results = await Promise.allSettled(
      ['A', 'B', 'C', 'D'].map((name) => forms.write(terminal, 'terminal', change('name', name))),
    );
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    const where = { formInstanceId: formId, fieldKey: 'name' };
    expect(await owner.fieldChange.count({ where })).toBe(1);
  });

  it('signale chaque champ invalide, sans répéter la valeur', async () => {
    const { operator, terminal, id } = await opened();
    const invalid = [
      ...change('name', 'x'.repeat(501)),
      ...change('copies', 'secret', 1),
      ...change('spouse', 'Y'),
      ...change('scan', 'fichier'),
      ...change('inconnu', 1),
    ];
    const answer = await failure(forms.write(terminal, 'terminal', invalid));
    expect(answer).toMatchObject({
      errors: [
        { path: 'name', code: 'too_long' },
        { path: 'copies', code: 'type' },
        { path: 'scan', code: 'file' },
        { path: 'inconnu', code: 'unknown_field' },
        { path: 'spouse', code: 'hidden' },
      ],
    });
    expect(JSON.stringify(answer)).not.toContain('secret');
    expect(await stateOf(id)).toBe('FORM_ACTIVE');
    // Seul le citoyen peut donner son accord.
    await forms.setHolder(operator, 'OPERATOR');
    expect(await failure(forms.write(operator, 'operator', change('agree', true)))).toMatchObject({
      errors: [{ path: 'agree', code: 'citizen_only' }],
    });
  });
});

describe('vérification et accord du citoyen', () => {
  it('va de la saisie à l’accord, puis l’annule à la moindre correction', async () => {
    const { operator, terminal, id, formId } = await opened();
    expect(await failure(forms.review(operator))).toMatchObject({ missing: ['name'] });
    await forms.write(terminal, 'terminal', [...change('name', 'Awa'), ...change('married', true)]);
    expect(await failure(forms.review(operator))).toMatchObject({ missing: ['spouse'] });
    await forms.write(terminal, 'terminal', change('spouse', 'Modou'));
    await forms.review(operator);
    await expect(forms.write(terminal, 'terminal', change('name', 'X', 1))).rejects.toThrow(
      'REVIEW',
    );
    await forms.requestConfirmation(operator);

    const { form } = await forms.view(terminal, 'terminal');
    await expect(forms.confirm(terminal, form!.revision - 1)).rejects.toThrow('a changé');
    await forms.confirm(terminal, form!.revision);
    const confirmed = () => owner.formInstance.findUniqueOrThrow({ where: { id: formId } });
    expect((await confirmed()).confirmedAt).not.toBeNull();
    await forms.edit(terminal, 'terminal');
    expect(await stateOf(id)).toBe('DATA_COLLECTION');
    expect((await confirmed()).confirmedAt).toBeNull();
  });

  it('n’écrit aucune valeur saisie dans l’audit', async () => {
    const { terminal, operator, formId } = await opened();
    await forms.write(terminal, 'terminal', change('name', 'Ndiaye-Secret'));
    await forms.setHolder(operator, 'OPERATOR');
    const trail = await owner.auditEvent.findMany({ where: { resourceId: formId } });
    expect(trail.map((event) => event.action)).toEqual(['form.opened', 'form.control_changed']);
    expect(JSON.stringify(trail)).not.toContain('Ndiaye-Secret');
  });
});

describe('protection des données', () => {
  it('n’affiche rien à la borne tant que la reprise n’est pas confirmée', async () => {
    const { operator, terminal, id } = await opened();
    await forms.write(terminal, 'terminal', change('name', 'Awa'));
    await owner.session.update({
      where: { id },
      data: { state: 'SESSION_RECOVERY', resumeState: 'DATA_COLLECTION' },
    });
    await expect(forms.view(terminal, 'terminal')).rejects.toThrow('SESSION_RECOVERY');
    expect((await forms.view(operator, 'operator')).form?.values.name?.value).toBe('Awa');
    await sessions.resumeOnOperator(operator);
    expect((await forms.view(terminal, 'terminal')).form?.values.name?.value).toBe('Awa');
  });

  it('un collègue du même service retrouve la saisie ; un autre service ne la voit pas', async () => {
    const { service, operator, terminal, template } = await opened();
    await forms.write(terminal, 'terminal', change('name', 'Awa'));
    const colleague = await newOperator(null, [service]);
    await sessions.setAvailability(colleague, true);
    await sessions.transferOwn(operator, { operatorId: colleague.id });
    await sessions.accept(colleague);
    const { form } = await forms.open(colleague, template.id);
    expect(form.values.name?.value).toBe('Awa');
    await expect(forms.view(operator, 'operator')).rejects.toThrow('Aucune session');

    const elsewhere = await newService('SHARED');
    const stranger = await newOperator(null, [elsewhere]);
    await sessions.setAvailability(stranger, true);
    await sessions.transferOwn(colleague, { serviceId: elsewhere.id });
    await sessions.accept(stranger);
    expect(await forms.view(stranger, 'operator')).toEqual({ form: null });
    await expect(forms.open(stranger, template.id)).rejects.toThrow('introuvable');
  });

  it.each<[Party]>([['operator'], ['guest']])(
    'un collègue invité lit le formulaire sans pouvoir y écrire (%s)',
    async (as) => {
      const { service, operator } = await opened();
      const guest = await newOperator(null, [service]);
      await sessions.setAvailability(guest, true);
      await invitations.invite(operator, guest.id);
      await expect(forms.view(guest, 'guest')).rejects.toThrow('Aucune session');
      await invitations.accept(guest);
      if (as === 'guest') expect((await forms.view(guest, as)).form).not.toBeNull();
      else await expect(forms.write(guest, as, change('name', 'X'))).rejects.toThrow('session');
    },
  );

  it('supprime les saisies d’une session terminée, pas celles en cours', async () => {
    const ended = await opened();
    await forms.write(ended.terminal, 'terminal', change('name', 'Awa'));
    await sessions.cancel(ended.terminal);
    const active = await opened();
    await cleaner.run();
    const left = (formInstanceId: string) =>
      Promise.all([
        owner.formInstance.count({ where: { id: formInstanceId } }),
        owner.fieldValue.count({ where: { formInstanceId } }),
        owner.fieldChange.count({ where: { formInstanceId } }),
      ]);
    expect(await left(ended.formId)).toEqual([0, 0, 0]);
    expect((await left(active.formId))[0]).toBe(1);
  });
});
