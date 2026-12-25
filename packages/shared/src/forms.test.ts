import { describe, expect, it } from 'vitest';
import {
  type FieldType,
  type FormDefinition,
  formDefinitionSchema,
  type FormField,
  missingFields,
  parseFieldValue,
  visibleFields,
} from './index.js';

const label = { fr: 'Libellé' };
const field = (key: string, type: FieldType, extra: object = {}) => ({
  key,
  type,
  label,
  ...extra,
});
const define = (...fields: object[]) => ({ sections: [{ key: 'main', title: label, fields }] });
const parse = (...fields: object[]): FormDefinition =>
  formDefinitionSchema.parse(define(...fields));
const accepts = (...fields: object[]) => formDefinitionSchema.safeParse(define(...fields)).success;

describe('définition de formulaire', () => {
  const options = [{ value: 'a', label }];

  it.each<[string, object[]]>([
    ['deux champs de même clé', [field('a', 'text'), field('a', 'text')]],
    ['une liste sans option', [field('a', 'select')]],
    ['des options hors d’une liste', [field('a', 'text', { options })]],
    ['une règle d’un autre type', [field('a', 'text', { rules: { min: 1 } })]],
    [
      'une condition sur un champ suivant',
      [
        field('a', 'text', { visibleWhen: [{ field: 'b', operator: 'filled' }] }),
        field('b', 'text'),
      ],
    ],
    ['une valeur par défaut invalide', [field('a', 'select', { options, defaultValue: 'z' })]],
    ['une confirmation présumée', [field('a', 'confirmation', { defaultValue: true })]],
    ['une propriété inconnue', [field('a', 'text', { pattern: '(a+)+$' })]],
    ['un libellé sans français', [{ key: 'a', type: 'text', label: { en: 'x' } }]],
  ])('refuse %s', (_label, fields) => {
    expect(accepts(...fields)).toBe(false);
  });

  it('accepte un champ complet', () => {
    expect(
      accepts(
        field('birthDate', 'date', {
          required: true,
          help: label,
          voicePrompt: label,
          rules: { notFuture: true },
          prefill: [{ source: 'IDENTITY_DOCUMENT', name: 'birthDate' }],
        }),
      ),
    ).toBe(true);
  });
});

describe('valeurs', () => {
  const value = (type: FieldType, input: unknown, extra: Partial<FormField> = {}) => {
    const result = parseFieldValue({ type, ...extra } as FormField, input, '2026-12-25');
    return result.ok ? result.value : `refus:${result.code}`;
  };
  const options = [
    { value: 'a', label },
    { value: 'b', label },
  ];

  it.each<[FieldType, unknown, unknown, Partial<FormField>?]>([
    ['text', '  Awa ', 'Awa'],
    ['text', '   ', 'refus:empty'],
    ['text', 'N’Diaye1', 'refus:format', { rules: { format: 'letters' } }],
    ['text', 'Aïssatou Bâ', 'Aïssatou Bâ', { rules: { format: 'letters' } }],
    ['text', 'abc', 'refus:too_long', { rules: { maxLength: 2 } }],
    ['text', 'a\u0000b', 'refus:format'],
    ['text', 'a\ud800b', 'refus:format'],
    ['number', 1.5, 'refus:integer', { rules: { integer: true } }],
    ['number', Number.NaN, 'refus:type'],
    ['number', 0, 'refus:too_small', { rules: { min: 1 } }],
    ['date', '2026-02-30', 'refus:type'],
    ['date', '2026-12-26', 'refus:future', { rules: { notFuture: true } }],
    ['date', '2026-12-25', '2026-12-25', { rules: { notFuture: true } }],
    ['phone', '77 123 45 67', '+221771234567'],
    ['phone', '0033 6 12 34 56 78', '+33612345678'],
    ['phone', '12', 'refus:format'],
    ['email', ' a@b.sn ', 'a@b.sn'],
    ['select', 'c', 'refus:option', { options }],
    ['multiselect', ['a', 'b', 'a'], ['a', 'b'], { options }],
    ['multiselect', [], 'refus:option', { options }],
    ['checkbox', 'true', 'refus:type'],
    ['confirmation', false, 'refus:type'],
    ['idReference', '1 234 1990 00123', '1234199000123'],
    ['address', { line: 'Rue 10', city: 'Bargny' }, { line: 'Rue 10', city: 'Bargny' }],
    ['address', { line: 'Rue 10' }, 'refus:type'],
    ['document', 'x', 'refus:file'],
  ])('%s : %j donne %j', (type, input, expected, extra) => {
    expect(value(type, input, extra)).toEqual(expected);
  });

  it('accepte l’apostrophe typographique dans un nom', () => {
    expect(value('text', 'N’Diaye', { rules: { format: 'letters' } })).toBe('N’Diaye');
  });
});

describe('visibilité', () => {
  const definition = parse(
    field('married', 'checkbox', { required: true }),
    field('spouse', 'text', {
      required: true,
      visibleWhen: [{ field: 'married', operator: 'equals', value: true }],
    }),
    field('spouseJob', 'text', {
      required: true,
      visibleWhen: [{ field: 'spouse', operator: 'filled' }],
    }),
  );
  const visible = (values: object) =>
    visibleFields(definition, values as Record<string, unknown>).map(({ key }) => key);

  it('suit les conditions, en cascade', () => {
    expect(visible({})).toEqual(['married']);
    expect(visible({ married: true, spouse: 'X' })).toEqual(['married', 'spouse', 'spouseJob']);
    // La valeur d'un champ redevenu masqué ne compte plus.
    expect(visible({ married: false, spouse: 'X' })).toEqual(['married']);
  });

  it('ne réclame que les champs visibles', () => {
    expect(missingFields(definition, { married: false })).toEqual([]);
    expect(missingFields(definition, { married: true })).toEqual(['spouse']);
  });
});
