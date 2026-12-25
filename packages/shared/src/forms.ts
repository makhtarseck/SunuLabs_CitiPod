import { localizedText } from './localized.js';
import { z } from './zod.js';

/** Types de champs du cahier des charges (§4.6). */
export const FIELD_TYPES = [
  'text',
  'number',
  'date',
  'address',
  'phone',
  'email',
  'select',
  'multiselect',
  'checkbox',
  'document',
  'photo',
  'idReference',
  'confirmation',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Champs dont la valeur est un fichier, déposé avec le dossier et non saisi. */
export const FILE_FIELD_TYPES = ['document', 'photo'] as const satisfies readonly FieldType[];

export const isFileField = (type: FieldType): boolean =>
  (FILE_FIELD_TYPES as readonly FieldType[]).includes(type);

/**
 * Formats de texte prédéfinis. Pas d'expression régulière libre : une expression mal écrite
 * suffirait à bloquer l'API.
 */
const TEXT_FORMATS = {
  letters: /^[\p{L}\p{M}'’ -]+$/u,
  digits: /^\d+$/,
  alphanumeric: /^[A-Za-z0-9]+$/,
} as const;

const key = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/);
const code = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
const isoDate = z.iso.date();
const scalar = z.union([z.string().max(200), z.number(), z.boolean()]);

const rulesSchema = z.strictObject({
  minLength: z.number().int().min(0).max(2_000).optional(),
  maxLength: z.number().int().min(1).max(2_000).optional(),
  format: z.enum(['letters', 'digits', 'alphanumeric']).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  integer: z.boolean().optional(),
  minDate: isoDate.optional(),
  maxDate: isoDate.optional(),
  /** Refuse une date future : naissance, délivrance d'une pièce. */
  notFuture: z.boolean().optional(),
});
type Rules = z.infer<typeof rulesSchema>;

const RULES_BY_TYPE: Partial<Record<FieldType, readonly (keyof Rules)[]>> = {
  text: ['minLength', 'maxLength', 'format'],
  number: ['min', 'max', 'integer'],
  date: ['minDate', 'maxDate', 'notFuture'],
};

/** Le champ est visible si toutes les conditions sont remplies. */
const conditionSchema = z.discriminatedUnion('operator', [
  z.strictObject({ field: key, operator: z.literal('filled') }),
  z.strictObject({ field: key, operator: z.enum(['equals', 'notEquals']), value: scalar }),
  z.strictObject({
    field: key,
    operator: z.literal('in'),
    value: z.array(scalar).min(1).max(50),
  }),
]);

/** Sources capables de préremplir un champ, avec le nom de l'information chez cette source. */
export const PREFILL_SOURCES = [
  'VOICE',
  'IDENTITY_DOCUMENT',
  'DOCUMENT_EXTRACTION',
  'EXTERNAL_SYSTEM',
] as const;

const fieldSchema = z.strictObject({
  key,
  type: z.enum(FIELD_TYPES),
  label: localizedText(),
  help: localizedText(500).optional(),
  /** Question lue au citoyen. */
  voicePrompt: localizedText(500).optional(),
  required: z.boolean().default(false),
  rules: rulesSchema.optional(),
  options: z
    .array(z.strictObject({ value: code, label: localizedText() }))
    .min(1)
    .max(300)
    .optional(),
  defaultValue: z.unknown().optional(),
  prefill: z
    .array(z.strictObject({ source: z.enum(PREFILL_SOURCES), name: key }))
    .max(4)
    .optional(),
  visibleWhen: z.array(conditionSchema).min(1).max(10).optional(),
});
export type FormField = z.infer<typeof fieldSchema>;

export const formDefinitionSchema = z
  .strictObject({
    sections: z
      .array(
        z.strictObject({
          key,
          title: localizedText(),
          fields: z.array(fieldSchema).min(1).max(100),
        }),
      )
      .min(1)
      .max(30),
  })
  .superRefine((definition, context) => {
    const issue = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path: ['sections', ...path], message });
    const previous = new Set<string>();
    const sections = new Set<string>();
    definition.sections.forEach((section, s) => {
      if (sections.has(section.key)) issue([s, 'key'], 'section en double');
      sections.add(section.key);
      section.fields.forEach((field, f) => {
        const path = [s, 'fields', f];
        if (previous.has(field.key)) issue([...path, 'key'], 'champ en double');
        const isChoice = field.type === 'select' || field.type === 'multiselect';
        if (isChoice !== (field.options !== undefined))
          issue([...path, 'options'], 'réservé aux listes, et obligatoire pour elles');
        const values = field.options?.map((option) => option.value) ?? [];
        if (new Set(values).size !== values.length) issue([...path, 'options'], 'option en double');
        const allowed = RULES_BY_TYPE[field.type] ?? [];
        for (const name of Object.keys(field.rules ?? {}))
          if (!allowed.includes(name as keyof Rules))
            issue([...path, 'rules', name], 'règle sans objet pour ce type');
        // Une condition ne vise que des champs placés avant : pas de cycle possible.
        field.visibleWhen?.forEach((condition, c) => {
          if (!previous.has(condition.field))
            issue([...path, 'visibleWhen', c, 'field'], 'doit viser un champ précédent');
        });
        if (field.defaultValue !== undefined) {
          // Une confirmation est un acte du citoyen : elle ne se présume pas.
          const accepted =
            field.type !== 'confirmation' && parseFieldValue(field, field.defaultValue).ok;
          if (!accepted) issue([...path, 'defaultValue'], 'valeur par défaut invalide');
        }
        previous.add(field.key);
      });
    });
  });
export type FormDefinition = z.infer<typeof formDefinitionSchema>;

export type FormValues = Readonly<Record<string, unknown>>;
export type ParsedValue = { ok: true; value: unknown } | { ok: false; code: string };

/** Caractères de contrôle et demi-caractères : illisibles, et refusés par PostgreSQL. */
const UNSAFE = /(?!\n)[\p{Cc}\p{Cs}]/u;
const safeText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !UNSAFE.test(text));

const addressSchema = z.strictObject({
  line: safeText(200),
  city: safeText(100),
  region: safeText(100).optional(),
});
const emailSchema = z.email().max(254);
const REFERENCE = /^[A-Z0-9]{5,20}$/;

/** Numéro international. Un numéro sénégalais peut être saisi sans indicatif. */
function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s.()-]/g, '').replace(/^00/, '+');
  if (/^(7[05678]|3[03])\d{7}$/.test(digits)) return `+221${digits}`;
  return /^\+[1-9]\d{6,14}$/.test(digits) ? digits : null;
}

const ok = (value: unknown): ParsedValue => ({ ok: true, value });
const refuse = (reason: string): ParsedValue => ({ ok: false, code: reason });

/** Contrôle et normalise une valeur. Même résultat dans l'API et dans les interfaces. */
export function parseFieldValue(
  { type, rules = {}, options = [] }: Pick<FormField, 'type' | 'rules' | 'options'>,
  input: unknown,
  today: string = new Date().toISOString().slice(0, 10),
): ParsedValue {
  const isOption = (value: unknown) => options.some((option) => option.value === value);
  switch (type) {
    case 'text': {
      if (typeof input !== 'string') return refuse('type');
      const text = input.trim();
      if (text.length === 0) return refuse('empty');
      if (UNSAFE.test(text)) return refuse('format');
      if (text.length < (rules.minLength ?? 1)) return refuse('too_short');
      if (text.length > (rules.maxLength ?? 500)) return refuse('too_long');
      return !rules.format || TEXT_FORMATS[rules.format].test(text) ? ok(text) : refuse('format');
    }
    case 'number': {
      if (typeof input !== 'number' || !Number.isFinite(input)) return refuse('type');
      if (rules.integer && !Number.isInteger(input)) return refuse('integer');
      if (rules.min !== undefined && input < rules.min) return refuse('too_small');
      return rules.max !== undefined && input > rules.max ? refuse('too_big') : ok(input);
    }
    case 'date': {
      if (!isoDate.safeParse(input).success) return refuse('type');
      const date = input as string;
      if (rules.notFuture && date > today) return refuse('future');
      if (rules.minDate && date < rules.minDate) return refuse('too_small');
      return rules.maxDate && date > rules.maxDate ? refuse('too_big') : ok(date);
    }
    case 'address': {
      const address = addressSchema.safeParse(input);
      return address.success ? ok(address.data) : refuse('type');
    }
    case 'phone': {
      const phone = typeof input === 'string' ? normalizePhone(input) : null;
      return phone ? ok(phone) : refuse('format');
    }
    case 'email': {
      const email = emailSchema.safeParse(typeof input === 'string' ? input.trim() : input);
      return email.success ? ok(email.data) : refuse('format');
    }
    case 'select':
      return isOption(input) ? ok(input) : refuse('option');
    case 'multiselect': {
      if (!Array.isArray(input) || input.length === 0 || !input.every(isOption))
        return refuse('option');
      return ok([...new Set(input as string[])]);
    }
    case 'checkbox':
      return typeof input === 'boolean' ? ok(input) : refuse('type');
    case 'confirmation':
      return input === true ? ok(true) : refuse('type');
    case 'idReference': {
      const reference = typeof input === 'string' ? input.replace(/\s/g, '').toUpperCase() : '';
      return REFERENCE.test(reference) ? ok(reference) : refuse('format');
    }
    case 'document':
    case 'photo':
      return refuse('file');
  }
}

export const formFields = (definition: FormDefinition): FormField[] =>
  definition.sections.flatMap((section) => section.fields);

const isFilled = (value: unknown): boolean => value !== undefined && value !== null;

/** Champs à présenter. Un champ masqué compte comme vide pour ceux qui en dépendent. */
export function visibleFields(definition: FormDefinition, values: FormValues): FormField[] {
  const visible = new Map<string, FormField>();
  for (const field of formFields(definition)) {
    const shown = (field.visibleWhen ?? []).every((condition) => {
      const value = visible.has(condition.field) ? values[condition.field] : undefined;
      const matches = (expected: unknown) =>
        Array.isArray(value) ? value.includes(expected) : value === expected;
      switch (condition.operator) {
        case 'filled':
          return isFilled(value);
        case 'equals':
          return matches(condition.value);
        case 'notEquals':
          return !matches(condition.value);
        case 'in':
          return condition.value.some(matches);
      }
    });
    if (shown) visible.set(field.key, field);
  }
  return [...visible.values()];
}

/** Champs obligatoires, visibles et encore vides. */
export function missingFields(definition: FormDefinition, values: FormValues): string[] {
  return visibleFields(definition, values)
    .filter((field) => field.required && !isFilled(values[field.key]))
    .map((field) => field.key);
}

/** Qui saisit en ce moment. L'autre voit les changements, sans pouvoir modifier. */
export const FORM_HOLDERS = ['CITIZEN', 'OPERATOR'] as const;
export type FormHolder = (typeof FORM_HOLDERS)[number];
