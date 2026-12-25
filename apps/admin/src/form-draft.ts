import {
  type FieldType,
  type FormDefinition,
  formDefinitionSchema,
  type FormField,
  type LocalizedText,
} from '@citipod/shared';
import { codeOf, freeCode } from './common.js';

/** Opérations sur un formulaire en cours de conception. Aucune ne modifie son argument. */
export type Section = FormDefinition['sections'][number];
export type Condition = NonNullable<FormField['visibleWhen']>[number];
export interface Place {
  section: number;
  /** Null : la section elle-même. */
  field: number | null;
}

export const BLANK: FormDefinition = {
  sections: [{ key: 'section', title: { fr: 'Informations' }, fields: [] }],
};

const PLACEHOLDER = 'champ';
const allKeys = ({ sections }: FormDefinition) =>
  sections.flatMap(({ fields }) => fields.map(({ key }) => key));

/** « Date de naissance » donne dateDeNaissance. */
export function keyOf(label: string): string {
  const [first = '', ...rest] = codeOf(label, 60).split('-');
  const key = first + rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');
  return (/^[a-z]/.test(key) ? key : `${PLACEHOLDER}${key}`).slice(0, 36);
}

export const isChoice = (type: FieldType) => type === 'select' || type === 'multiselect';

export function addField(
  definition: FormDefinition,
  section: number,
  type: FieldType,
): FormDefinition {
  const field: FormField = {
    key: freeCode(PLACEHOLDER, allKeys(definition), ''),
    type,
    label: { fr: '' },
    required: false,
    ...(isChoice(type) && { options: [{ value: 'choix-1', label: { fr: '' } }] }),
  };
  return editSection(definition, section, (current) => ({
    ...current,
    fields: [...current.fields, field],
  }));
}

export function addSection(definition: FormDefinition): FormDefinition {
  const keys = definition.sections.map(({ key }) => key);
  const section = { key: freeCode('section', keys, ''), title: { fr: '' }, fields: [] };
  return { sections: [...definition.sections, section] };
}

export const editSection = (
  { sections }: FormDefinition,
  index: number,
  change: (section: Section) => Section,
): FormDefinition => ({
  sections: sections.map((section, i) => (i === index ? change(section) : section)),
});

export const editField = (
  definition: FormDefinition,
  { section, field }: Place,
  change: (field: FormField) => FormField,
): FormDefinition =>
  editSection(definition, section, (current) => ({
    ...current,
    fields: current.fields.map((item, i) => (i === field ? change(item) : item)),
  }));

/** Change l'identifiant d'un champ, et les conditions qui le citent. */
export function renameField(definition: FormDefinition, place: Place, key: string): FormDefinition {
  const before = fieldAt(definition, place)?.key;
  const renamed = editField(definition, place, (field) => ({ ...field, key }));
  return {
    sections: renamed.sections.map((section) => ({
      ...section,
      fields: section.fields.map((field) =>
        field.visibleWhen
          ? {
              ...field,
              visibleWhen: field.visibleWhen.map((condition) =>
                condition.field === before ? { ...condition, field: key } : condition,
              ),
            }
          : field,
      ),
    })),
  };
}

/**
 * Change le libellé. L'identifiant d'un champ nouveau le suit, tant qu'il n'a pas été choisi à la
 * main ; celui d'un champ déjà enregistré ne bouge pas, car un système connecté peut l'attendre.
 */
export function relabel(
  definition: FormDefinition,
  place: Place,
  label: LocalizedText,
  known: ReadonlySet<string>,
): FormDefinition {
  const field = fieldAt(definition, place);
  if (!field) return definition;
  const others = allKeys(definition).filter((key) => key !== field.key);
  const derived = (text: string) => freeCode(text ? keyOf(text) : PLACEHOLDER, others, '');
  const follows =
    !known.has(field.key) &&
    (/^champ\d*$/.test(field.key) || field.key === derived(field.label.fr));
  const labelled = editField(definition, place, (current) => ({ ...current, label }));
  return follows ? renameField(labelled, place, derived(label.fr)) : labelled;
}

export const fieldAt = ({ sections }: FormDefinition, { section, field }: Place) =>
  field === null ? undefined : sections[section]?.fields[field];

export function remove({ sections }: FormDefinition, { section, field }: Place): FormDefinition {
  if (field === null) return { sections: sections.filter((_, i) => i !== section) };
  return editSection({ sections }, section, (current) => ({
    ...current,
    fields: current.fields.filter((_, i) => i !== field),
  }));
}

/** Déplace d'un cran. Au bord d'une section, le champ passe dans la voisine. Null : impossible. */
export function move(
  { sections }: FormDefinition,
  { section, field }: Place,
  step: -1 | 1,
): { definition: FormDefinition; place: Place } | null {
  const target = section + step;
  if (field === null) {
    if (!sections[target]) return null;
    return {
      definition: { sections: swap(sections, section, target) },
      place: { section: target, field: null },
    };
  }
  const { fields } = sections[section]!;
  if (fields[field + step])
    return {
      definition: editSection({ sections }, section, (current) => ({
        ...current,
        fields: swap(fields, field, field + step),
      })),
      place: { section, field: field + step },
    };
  const neighbour = sections[target];
  if (!neighbour) return null;
  const moved = fields[field]!;
  const index = step === 1 ? 0 : neighbour.fields.length;
  const without = remove({ sections }, { section, field });
  return {
    definition: editSection(without, target, (current) => ({
      ...current,
      fields: current.fields.toSpliced(index, 0, moved),
    })),
    place: { section: target, field: index },
  };
}

function swap<T>(items: readonly T[], a: number, b: number): T[] {
  return items.map((item, i) => (i === a ? items[b]! : i === b ? items[a]! : item));
}

/** Champs qu'une condition peut viser : placés avant, et dont la valeur se compare. */
export function previousFields(definition: FormDefinition, { section, field }: Place): FormField[] {
  return definition.sections.flatMap(({ fields }, s) =>
    fields.filter(
      ({ type }, f) =>
        (s < section || (s === section && f < (field ?? 0))) &&
        type !== 'document' &&
        type !== 'photo' &&
        type !== 'address',
    ),
  );
}

export interface Problem {
  place: Place;
  message: string;
}

/** Ce que l'API refuserait, en clair et à sa place. */
export function problemsOf(definition: FormDefinition): Problem[] {
  const result = formDefinitionSchema.safeParse(definition);
  if (result.success) return [];
  const problems = result.error.issues.map(({ path, code, message }): Problem => {
    const [, section, part, field, ...rest] = path;
    const place = {
      section: typeof section === 'number' ? section : 0,
      field: part === 'fields' && typeof field === 'number' ? field : null,
    };
    if (place.field === null) {
      if (part === 'title') return { place, message: 'Titre à remplir' };
      if (part === 'fields') return { place, message: 'Ajoutez au moins un champ' };
      return { place, message: 'Section à vérifier' };
    }
    return { place, message: fieldProblem(rest, code === 'custom' ? message : undefined) };
  });
  // Un même oubli peut être signalé deux fois.
  return problems.filter(
    (item, i) =>
      problems.findIndex((other) => JSON.stringify(other) === JSON.stringify(item)) === i,
  );
}

function fieldProblem([part, , detail]: PropertyKey[], message: string | undefined): string {
  switch (part) {
    case 'label':
      return 'Libellé en français à remplir';
    case 'help':
      return 'Aide : le français est obligatoire';
    case 'voicePrompt':
      return 'Question lue : le français est obligatoire';
    case 'key':
      return message
        ? 'Identifiant déjà utilisé'
        : 'Identifiant : une minuscule, puis des lettres ou des chiffres';
    case 'options':
      return detail === 'label' ? 'Choix : libellé en français à remplir' : 'Choix à vérifier';
    case 'rules':
      return 'Limites à vérifier';
    case 'visibleWhen':
      return message ? 'Condition : visez un champ placé avant' : 'Condition à compléter';
    case 'defaultValue':
      return 'La valeur de départ ne respecte pas les limites';
    default:
      return 'Champ à vérifier';
  }
}
