import {
  type FormField,
  type FormHolder,
  formDefinitionSchema,
  type FormView,
} from '@citipod/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client.js';
import { type Change, FormStore } from './form-store.js';
import { fromInput, toInput } from './input.js';

const label = { fr: 'Libellé' };
const definition = formDefinitionSchema.parse({
  sections: [
    {
      key: 'main',
      title: label,
      fields: [
        { key: 'name', type: 'text', label },
        { key: 'minor', type: 'checkbox', label },
        {
          key: 'guardian',
          type: 'text',
          label,
          visibleWhen: [{ field: 'minor', operator: 'equals', value: true }],
        },
        { key: 'proof', type: 'document', label },
      ],
    },
  ],
});
const field = (key: string) => definition.sections[0]!.fields.find((item) => item.key === key)!;
const ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4be1';
const view = (
  revision: number,
  values: Record<string, [unknown, number]> = {},
  holder: FormHolder = 'CITIZEN',
): FormView => ({
  id: ID,
  revision,
  holder,
  confirmedAt: null,
  voiceEnabled: false,
  template: { id: ID, name: label },
  definition,
  values: Object.fromEntries(
    Object.entries(values).map(([key, [value, of]]) => [
      key,
      {
        value,
        revision: of,
        source: 'CITIZEN',
        validationStatus: 'CONFIRMED',
        uncertain: false,
      },
    ]),
  ),
  case: {
    reference: 'CP-0000-0000-0000',
    status: 'DRAFT',
    savedAt: null,
    submittedAt: null,
    requiredDocuments: [],
    attachments: [],
  },
});
const signal = (revision: number, values: Record<string, unknown> = {}) => ({
  formId: ID,
  revision,
  holder: 'CITIZEN' as const,
  confirmed: false,
  voiceEnabled: false,
  values: Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      {
        value,
        source: 'CITIZEN',
        confidence: null,
        validationStatus: 'CONFIRMED',
        uncertain: false,
        revision,
      },
    ]),
  ),
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function open(form = view(1)) {
  const send = vi.fn<(changes: Change[]) => Promise<FormView | null>>();
  const reload = vi.fn();
  const store = new FormStore('CITIZEN', send, reload);
  store.receive(form);
  return { store, send, reload, wait: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
}

describe('saisie partagée', () => {
  it('envoie après une pause, une seule fois, sur la révision connue', async () => {
    const { store, send, wait } = open(view(4, { name: ['A', 3] }));
    send.mockResolvedValue(view(5, { name: ['Awa', 4] }));
    store.input(field('name'), 'Aw');
    await wait(300);
    store.input(field('name'), 'Awa');
    await wait(400);
    expect(send).not.toHaveBeenCalled();
    await wait(200);
    expect(send.mock.calls).toEqual([[[{ field: 'name', value: 'Awa', baseRevision: 3 }]]]);
    expect(store.state).toMatchObject({ form: { revision: 5 }, drafts: {} });
  });

  it('garde le texte d’un champ actif, avec son espace, jusqu’à ce qu’il soit quitté', async () => {
    const { store, send, wait } = open();
    send.mockResolvedValue(view(2, { name: ['Awa', 1] }));
    store.focus('name');
    store.input(field('name'), 'Awa ');
    await wait(500);
    expect(store.state.drafts['name']).toMatchObject({ input: 'Awa ', saved: true });
    store.blur('name');
    expect(store.state.drafts).toEqual({});
  });

  it('montre ce qui vient d’être lu, même dans un champ encore actif', async () => {
    const { store, send, wait } = open();
    send.mockResolvedValue(view(2, { name: ['Awa', 1] }));
    store.focus('name');
    store.input(field('name'), 'Awa');
    await wait(500);
    store.receive(view(3, { name: ['Exemple', 2] }));
    expect(store.state.drafts).toEqual({});
  });

  it('n’envoie pas deux fois en parallèle, et reprend la nouvelle révision', async () => {
    const { store, send, wait } = open();
    let answer = (_: FormView) => {};
    send.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    send.mockResolvedValueOnce(view(3, { name: ['Awa Ba', 2] }));
    store.input(field('name'), 'Awa');
    await wait(500);
    store.input(field('name'), 'Awa Ba');
    await wait(1_000);
    expect(send).toHaveBeenCalledTimes(1);
    answer(view(2, { name: ['Awa', 1] }));
    await wait(0);
    expect(send.mock.calls[1]).toEqual([[{ field: 'name', value: 'Awa Ba', baseRevision: 1 }]]);
    expect(store.state.drafts).toEqual({});
  });

  it('garde la saisie pendant une coupure, puis l’envoie', async () => {
    const { store, send, wait } = open();
    send.mockRejectedValueOnce(new ApiError(0, 'panne'));
    send.mockResolvedValueOnce(view(2, { name: ['Awa', 1] }));
    store.input(field('name'), 'Awa');
    await wait(500);
    expect(store.state).toMatchObject({ problem: 'offline', drafts: { name: { input: 'Awa' } } });
    await wait(3_000);
    expect(store.state).toMatchObject({ problem: null, drafts: {} });
  });

  it('abandonne une saisie refusée et relit la version gardée', async () => {
    const { store, send, reload, wait } = open();
    send.mockRejectedValueOnce(new ApiError(409, 'changé'));
    store.input(field('name'), 'Awa');
    await wait(500);
    expect(store.state).toMatchObject({ problem: 'refused', drafts: {} });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ne montre une erreur qu’une fois le champ quitté, et n’envoie rien', async () => {
    const { store, send, wait } = open();
    store.input(field('name'), 'x'.repeat(501));
    await wait(1_000);
    expect(store.state.drafts['name']?.left).toBe(false);
    store.blur('name');
    await wait(1_000);
    expect(store.state.drafts['name']).toMatchObject({ left: true, parsed: { code: 'too_long' } });
    expect(send).not.toHaveBeenCalled();
  });

  it('n’envoie pas un champ devenu masqué', async () => {
    const { store, send, wait } = open(view(1, { minor: [true, 1] }));
    send.mockResolvedValue(view(2, { minor: [false, 2] }));
    store.input(field('guardian'), 'Awa');
    store.input(field('minor'), false);
    await wait(500);
    expect(send.mock.calls).toEqual([[[{ field: 'minor', value: false, baseRevision: 1 }]]]);
  });

  it('perd la main : ses brouillons ne partent plus', async () => {
    const { store, send, wait } = open();
    store.input(field('name'), 'Awa');
    store.receive(view(2, {}, 'OPERATOR'));
    await wait(5_000);
    expect(send).not.toHaveBeenCalled();
    expect(store.state.drafts).toEqual({});
  });

  it('attend la fin des envois avant une étape, et l’empêche hors connexion', async () => {
    const { store, send } = open();
    send.mockResolvedValueOnce(view(2, { name: ['Awa', 1] }));
    store.input(field('name'), 'Awa');
    await store.settle();
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRejectedValue(new ApiError(503, 'panne'));
    store.input(field('name'), 'Awa Ba');
    await expect(store.settle()).rejects.toThrow('ne répond pas');
    store.stop();
  });
});

describe('passage à l’étape suivante', () => {
  it('est empêché par une saisie refusée, une fois', async () => {
    const { store, send } = open();
    send.mockRejectedValueOnce(new ApiError(409, 'changé'));
    store.input(field('name'), 'Awa');
    await expect(store.settle()).rejects.toThrow('n’a pas été gardée');
    await store.settle();
  });

  it('est empêché par une réponse invalide encore à l’écran', async () => {
    const { store, send } = open(view(1, { name: ['Awa', 1] }));
    store.input(field('name'), 'x'.repeat(501));
    await expect(store.settle()).rejects.toThrow('à corriger');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('changements de l’autre participant', () => {
  it('s’affichent sans relecture quand ils se suivent', () => {
    const { store, reload } = open();
    store.signal(signal(2, { name: 'Awa' }));
    expect(store.state.form?.values['name']?.value).toBe('Awa');
    // Annonce de sa propre saisie, déjà connue.
    store.signal(signal(2, { name: 'Awa' }));
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ['un message a été manqué', signal(3, { name: 'Awa' })],
    ['une étape ou un justificatif a changé', signal(2)],
    ['une pièce est arrivée', signal(2, { proof: ID })],
    [
      'un autre formulaire est ouvert',
      { ...signal(2, { name: 'x' }), formId: ID.replace('1', '2') },
    ],
  ])('relit tout si %s', (_label, change) => {
    const { store, reload } = open();
    store.signal(change);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignore une réponse en retard', () => {
    const { store } = open(view(5));
    store.receive(view(4));
    expect(store.state.form?.revision).toBe(5);
  });
});

describe('valeurs saisies', () => {
  const of = (type: FormField['type'], extra = {}) =>
    ({ key: 'x', type, label, required: false, ...extra }) as FormField;
  const read = (type: FormField['type'], input: unknown, extra = {}) => {
    const result = fromInput(of(type, extra), input);
    return result.ok ? result.value : `refus:${result.code}`;
  };

  it.each<[FormField['type'], unknown, unknown]>([
    ['date', { day: '5', month: '3', year: '1990' }, '1990-03-05'],
    ['date', { day: '31', month: '2', year: '1990' }, 'refus:type'],
    ['date', { day: '5', month: '', year: '' }, 'refus:type'],
    ['date', { day: '', month: '', year: '' }, null],
    ['number', '1 200,5', 1200.5],
    ['number', 'abc', 'refus:type'],
    ['number', '', null],
    ['address', { line: 'Rue 10', city: 'Dakar', region: ' ' }, { line: 'Rue 10', city: 'Dakar' }],
    ['address', { line: '', city: ' ', region: '' }, null],
    ['confirmation', false, null],
    ['checkbox', false, false],
    ['multiselect', [], null],
    ['text', '  ', null],
  ])('%s : %j donne %j', (type, input, expected) => {
    expect(read(type, input)).toEqual(expected);
  });

  it('une valeur enregistrée se retrouve dans le champ', () => {
    expect(toInput(of('date'), '1990-03-05')).toEqual({ day: '05', month: '03', year: '1990' });
    expect(toInput(of('address'), { line: 'a', city: 'b' })).toEqual({
      line: 'a',
      city: 'b',
      region: '',
    });
    expect(toInput(of('number'), 0)).toBe('0');
  });
});
