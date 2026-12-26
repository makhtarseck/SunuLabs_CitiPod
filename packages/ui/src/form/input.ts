import {
  type FormField,
  type FormValue,
  type FormView,
  parseFieldValue,
  type ParsedValue,
  visibleFields,
} from '@citipod/shared';

/** Date en cours de saisie. Le champ du navigateur suit la langue de la machine, pas la nôtre. */
export interface DateInput {
  day: string;
  month: string;
  year: string;
}
export interface AddressInput {
  line: string;
  city: string;
  region: string;
}

/** Formulaire à lire : celui d'une session, ou celui d'un dossier déposé. */
export interface FormContent {
  definition: FormView['definition'];
  values: Record<string, Pick<FormValue, 'value'> & Partial<FormValue>>;
}

const two = (text: string) => text.padStart(2, '0');

/** Valeur enregistrée, sous la forme que le champ affiche. */
export function toInput({ type }: Pick<FormField, 'type'>, value: unknown): unknown {
  switch (type) {
    case 'date': {
      const [year = '', month = '', day = ''] = typeof value === 'string' ? value.split('-') : [];
      return { day, month, year } satisfies DateInput;
    }
    case 'address':
      return { line: '', city: '', region: '', ...(value as object | null) } satisfies AddressInput;
    case 'multiselect':
      return value ?? [];
    case 'checkbox':
    case 'confirmation':
      return value === true;
    case 'number':
      return value == null ? '' : String(value);
    default:
      return value ?? '';
  }
}

/** Contrôle ce qui est saisi, avec les règles de l'API. Un champ vidé donne null. */
export function fromInput(field: FormField, input: unknown): ParsedValue {
  const empty: ParsedValue = { ok: true, value: null };
  switch (field.type) {
    case 'date': {
      const { day, month, year } = input as DateInput;
      if (!day && !month && !year) return empty;
      return parseFieldValue(field, `${year}-${two(month)}-${two(day)}`);
    }
    case 'address': {
      const { line, city, region } = input as AddressInput;
      if (![line, city, region].some((text) => text.trim())) return empty;
      return parseFieldValue(field, { line, city, ...(region.trim() && { region }) });
    }
    case 'multiselect':
      return (input as unknown[]).length === 0 ? empty : parseFieldValue(field, input);
    case 'confirmation':
      return input ? parseFieldValue(field, true) : empty;
    case 'checkbox':
      return parseFieldValue(field, input);
    case 'number': {
      const text = (input as string).replace(/\s/g, '').replace(',', '.');
      return text ? parseFieldValue(field, Number(text)) : empty;
    }
    default:
      return (input as string).trim() ? parseFieldValue(field, input) : empty;
  }
}

export const valuesOf = (form: FormContent): Record<string, unknown> =>
  Object.fromEntries(Object.entries(form.values).map(([key, { value }]) => [key, value]));

/** Réponses affichées, lues ou entendues, que personne n'a encore confirmées. */
export function pendingFields(form: FormContent): { field: FormField; uncertain: boolean }[] {
  return visibleFields(form.definition, valuesOf(form)).flatMap((field) => {
    const value = form.values[field.key];
    return value?.validationStatus === 'PENDING'
      ? [{ field, uncertain: value.uncertain === true }]
      : [];
  });
}

/** Pièces obligatoires qui manquent encore. */
export function missingDocuments({ case: { requiredDocuments, attachments } }: FormView) {
  const provided = new Set(
    attachments.filter(({ kind }) => kind === 'SUPPORTING').map(({ code }) => code),
  );
  return requiredDocuments.filter(({ code, mandatory }) => mandatory && !provided.has(code));
}
