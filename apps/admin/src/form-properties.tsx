import type { FieldType, FormDefinition, FormField, PREFILL_SOURCES } from '@citipod/shared';
import { Button, Check, FieldGroup, SelectField, TextField } from '@citipod/ui';
import { type ReactNode, useState } from 'react';
import { freeCode, LocalizedField } from './common.js';
import {
  type Condition,
  editField,
  editSection,
  isChoice,
  type Place,
  previousFields,
  relabel,
  renameField,
} from './form-draft.js';

/** Types de champs, dans l'ordre où ils sont proposés. */
export const FIELD_NAMES: Record<FieldType, string> = {
  text: 'Texte court',
  number: 'Nombre',
  date: 'Date',
  select: 'Choix unique',
  multiselect: 'Choix multiples',
  checkbox: 'Case à cocher',
  phone: 'Téléphone',
  email: 'E-mail',
  address: 'Adresse',
  idReference: 'Référence d’identité',
  document: 'Document justificatif',
  photo: 'Photo',
  confirmation: 'Certification du citoyen',
};

interface Editing {
  definition: FormDefinition;
  place: Place;
  onChange: (definition: FormDefinition) => void;
}

export function SectionProperties({ definition, place, onChange }: Editing) {
  return (
    <LocalizedField
      label="Titre de la section"
      required
      value={definition.sections[place.section]!.title}
      onChange={(title) =>
        onChange(
          editSection(definition, place.section, (section) => ({
            ...section,
            title: title ?? { fr: '' },
          })),
        )
      }
    />
  );
}

export function FieldProperties({
  definition,
  place,
  known,
  field,
  onChange,
}: Editing & {
  field: FormField;
  /** Identifiants déjà enregistrés : ils ne suivent plus le libellé. */
  known: ReadonlySet<string>;
}) {
  const set = (values: Partial<FormField>) =>
    onChange(editField(definition, place, (current) => clean({ ...current, ...values })));
  const { type } = field;
  const isFile = type === 'document' || type === 'photo';
  return (
    <div className="desk__form">
      <p>{FIELD_NAMES[type]}</p>
      <LocalizedField
        label="Libellé"
        required
        value={field.label}
        onChange={(label) => onChange(relabel(definition, place, label ?? { fr: '' }, known))}
      />
      <Check
        type="checkbox"
        label="Champ obligatoire"
        checked={field.required}
        onChange={(event) => set({ required: event.target.checked })}
      />
      {isChoice(type) && <Options field={field} onChange={(options) => set({ options })} />}
      <Rules field={field} onChange={(rules) => set({ rules })} />
      <DefaultValue field={field} onChange={(defaultValue) => set({ defaultValue })} />
      <Fold title="Aide et question lue" filled={!!field.help || !!field.voicePrompt}>
        <LocalizedField
          label="Aide"
          help="Affichée sous le champ."
          maxLength={500}
          value={field.help}
          onChange={(help) => set({ help })}
        />
        {!isFile && (
          <LocalizedField
            label="Question lue au citoyen"
            maxLength={500}
            value={field.voicePrompt}
            onChange={(voicePrompt) => set({ voicePrompt })}
          />
        )}
      </Fold>
      {!isFile && type !== 'confirmation' && (
        <Fold title="Préremplissage" filled={!!field.prefill}>
          <Prefill field={field} onChange={(prefill) => set({ prefill })} />
        </Fold>
      )}
      <Fold title="Afficher sous condition" filled={!!field.visibleWhen}>
        <Conditions
          definition={definition}
          place={place}
          value={field.visibleWhen ?? []}
          onChange={(visibleWhen) => set({ visibleWhen })}
        />
      </Fold>
      <Fold title="Réglage technique" filled={false}>
        <TextField
          label="Identifiant technique"
          help="Nom du champ pour le système de l’administration."
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          value={field.key}
          onChange={(event) => onChange(renameField(definition, place, event.target.value))}
        />
      </Fold>
    </div>
  );
}

/** Réglage secondaire, replié tant qu'il ne sert pas. */
function Fold({
  title,
  filled,
  children,
}: {
  title: string;
  filled: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(filled);
  return (
    <details
      className="editor__fold"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{title}</summary>
      <div className="desk__form">{children}</div>
    </details>
  );
}

/** Une propriété vide n'existe pas : l'API refuse les listes et les textes vides. */
function clean(field: FormField): FormField {
  const isEmpty = (value: unknown) =>
    value === undefined ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === 'object' && value !== null && Object.keys(value).length === 0);
  return Object.fromEntries(
    Object.entries(field).filter(([name, value]) => name === 'options' || !isEmpty(value)),
  ) as FormField;
}

function Options({
  field: { options = [] },
  onChange,
}: {
  field: FormField;
  onChange: (options: NonNullable<FormField['options']>) => void;
}) {
  return (
    <section className="desk__form" aria-label="Choix proposés">
      <h3>Choix proposés</h3>
      {options.map((option, index) => (
        <div key={option.value} className="desk__item">
          <LocalizedField
            label={`Choix ${index + 1}`}
            required
            value={option.label}
            onChange={(label) =>
              onChange(
                options.map((item, i) =>
                  i === index ? { ...item, label: label ?? { fr: '' } } : item,
                ),
              )
            }
          />
          <div className="desk__actions">
            <Button
              variant="secondary"
              icon="delete"
              disabled={options.length === 1}
              aria-label={`Retirer le choix ${option.label.fr || index + 1}`}
              onClick={() => onChange(options.filter((_, i) => i !== index))}
            >
              Retirer
            </Button>
          </div>
        </div>
      ))}
      <div className="desk__actions">
        <Button
          variant="secondary"
          icon="add"
          onClick={() => {
            const taken = options.map(({ value }) => value);
            const value = freeCode(`choix-${options.length + 1}`, taken);
            onChange([...options, { value, label: { fr: '' } }]);
          }}
        >
          Ajouter un choix
        </Button>
      </div>
    </section>
  );
}

type RuleSet = NonNullable<FormField['rules']>;

const FORMATS = {
  letters: 'Lettres seulement',
  digits: 'Chiffres seulement',
  alphanumeric: 'Lettres sans accent et chiffres',
} as const;

function Rules({
  field: { type, rules = {} },
  onChange,
}: {
  field: FormField;
  onChange: (rules: RuleSet) => void;
}) {
  const set = (values: Partial<RuleSet>) =>
    onChange(
      Object.fromEntries(
        Object.entries({ ...rules, ...values }).filter(([, value]) => value !== undefined),
      ),
    );
  const bound = (name: 'min' | 'max' | 'minLength' | 'maxLength', label: string) => (
    <NumberInput label={label} value={rules[name]} onChange={(value) => set({ [name]: value })} />
  );
  const day = (name: 'minDate' | 'maxDate', label: string) => (
    <TextField
      label={label}
      type="date"
      value={rules[name] ?? ''}
      onChange={(event) => set({ [name]: event.target.value || undefined })}
    />
  );
  if (type === 'text')
    return (
      <>
        <div className="cp-form__grid">
          {bound('minLength', 'Longueur minimale')}
          {bound('maxLength', 'Longueur maximale')}
        </div>
        <SelectField
          label="Caractères acceptés"
          value={rules.format ?? ''}
          onChange={(event) =>
            set({ format: (event.target.value || undefined) as RuleSet['format'] })
          }
        >
          <option value="">Tous</option>
          {Object.entries(FORMATS).map(([format, label]) => (
            <option key={format} value={format}>
              {label}
            </option>
          ))}
        </SelectField>
      </>
    );
  if (type === 'number')
    return (
      <>
        <div className="cp-form__grid">
          {bound('min', 'Minimum')}
          {bound('max', 'Maximum')}
        </div>
        <Check
          type="checkbox"
          label="Nombre entier"
          checked={rules.integer ?? false}
          onChange={(event) => set({ integer: event.target.checked || undefined })}
        />
      </>
    );
  if (type === 'date')
    return (
      <>
        <Check
          type="checkbox"
          label="Refuser une date future"
          checked={rules.notFuture ?? false}
          onChange={(event) => set({ notFuture: event.target.checked || undefined })}
        />
        <div className="cp-form__grid">
          {day('minDate', 'Pas avant le')}
          {day('maxDate', 'Pas après le')}
        </div>
      </>
    );
  return null;
}

function NumberInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <TextField
      label={label}
      type="number"
      step="any"
      value={value ?? ''}
      onChange={(event) =>
        onChange(event.target.value === '' ? undefined : Number(event.target.value))
      }
    />
  );
}

/** Valeur déjà présente à l'ouverture du formulaire. */
function DefaultValue({
  field: { type, defaultValue, options = [] },
  onChange,
}: {
  field: FormField;
  onChange: (value: unknown) => void;
}) {
  const label = 'Valeur de départ';
  if (type === 'number')
    return (
      <NumberInput label={label} value={defaultValue as number | undefined} onChange={onChange} />
    );
  if (type === 'text')
    return (
      <TextField
        label={label}
        autoComplete="off"
        value={(defaultValue as string | undefined) ?? ''}
        onChange={(event) => onChange(event.target.value || undefined)}
      />
    );
  if (type === 'select')
    return (
      <SelectField
        label={label}
        value={(defaultValue as string | undefined) ?? ''}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">Aucune</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label.fr || option.value}
          </option>
        ))}
      </SelectField>
    );
  if (defaultValue === undefined) return null;
  return (
    <div className="desk__actions">
      <Button variant="secondary" icon="delete" onClick={() => onChange(undefined)}>
        Retirer la valeur de départ
      </Button>
    </div>
  );
}

/** Informations que chaque lecture sait donner. */
const READ_ON_PAPER = { documentNumber: 'Numéro', issueDate: 'Date de délivrance' };
const HEARD = {
  lastName: 'Nom',
  firstName: 'Prénoms',
  birthDate: 'Date de naissance',
  birthPlace: 'Lieu de naissance',
};
const SOURCES = [
  {
    source: 'IDENTITY_DOCUMENT',
    label: 'Lu sur la pièce d’identité',
    names: {
      ...HEARD,
      nationality: 'Nationalité',
      documentNumber: 'Numéro de la pièce',
      issueDate: 'Date de délivrance',
      expiryDate: 'Date d’expiration',
    },
  },
  { source: 'DOCUMENT_EXTRACTION', label: 'Lu sur un justificatif', names: READ_ON_PAPER },
  { source: 'VOICE', label: 'Entendu quand le citoyen se présente', names: HEARD },
] as const satisfies readonly {
  source: (typeof PREFILL_SOURCES)[number];
  label: string;
  names: Record<string, string>;
}[];

function Prefill({
  field: { prefill = [] },
  onChange,
}: {
  field: FormField;
  onChange: (prefill: NonNullable<FormField['prefill']>) => void;
}) {
  return (
    <FieldGroup label="D’où vient la valeur" help="Le citoyen vérifie toujours la valeur proposée.">
      {SOURCES.map(({ source, label, names }) => {
        const current = prefill.find((item) => item.source === source)?.name ?? '';
        // Un nom inconnu ici, posé par l'API, reste affiché et conservé.
        const choices: Record<string, string> = {
          ...names,
          ...(current && !(current in names) && { [current]: current }),
        };
        return (
          <SelectField
            key={source}
            label={label}
            value={current}
            onChange={(event) =>
              onChange([
                ...prefill.filter((item) => item.source !== source),
                ...(event.target.value ? [{ source, name: event.target.value }] : []),
              ])
            }
          >
            <option value="">Non</option>
            {Object.entries(choices).map(([name, text]) => (
              <option key={name} value={name}>
                {text}
              </option>
            ))}
          </SelectField>
        );
      })}
    </FieldGroup>
  );
}

const OPERATORS = {
  filled: 'est rempli',
  equals: 'est égal à',
  notEquals: 'est différent de',
  in: 'est l’un de',
} as const;

function Conditions({
  definition,
  place,
  value,
  onChange,
}: {
  definition: FormDefinition;
  place: Place;
  value: readonly Condition[];
  onChange: (value: Condition[]) => void;
}) {
  const fields = previousFields(definition, place);
  const replace = (index: number, condition: Condition) =>
    onChange(value.map((item, i) => (i === index ? condition : item)));
  return (
    <section className="desk__form" aria-label="Affichage sous condition">
      <h3>Afficher seulement si</h3>
      {value.length === 0 && <p>Toujours affiché.</p>}
      {value.map((condition, index) => {
        const target = fields.find(({ key }) => key === condition.field);
        return (
          <div key={index} className="desk__item">
            <SelectField
              label="Champ"
              value={condition.field}
              onChange={(event) =>
                replace(index, { field: event.target.value, operator: 'filled' })
              }
            >
              {!target && <option value={condition.field}>Champ absent : {condition.field}</option>}
              {fields.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label.fr || item.key}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Condition"
              value={condition.operator}
              onChange={(event) =>
                replace(index, withOperator(condition.field, event.target.value, target))
              }
            >
              {Object.entries(OPERATORS)
                // Une liste de valeurs ne se choisit que parmi des options.
                .filter(
                  ([operator]) =>
                    operator !== 'in' || condition.operator === 'in' || target?.options,
                )
                .map(([operator, label]) => (
                  <option key={operator} value={operator}>
                    {label}
                  </option>
                ))}
            </SelectField>
            <ConditionValue
              condition={condition}
              target={target}
              onChange={(next) => replace(index, next)}
            />
            <div className="desk__actions">
              <Button
                variant="secondary"
                icon="delete"
                aria-label={`Retirer la condition ${index + 1}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                Retirer
              </Button>
            </div>
          </div>
        );
      })}
      {fields.length > 0 && value.length < 10 && (
        <div className="desk__actions">
          <Button
            variant="secondary"
            icon="add"
            onClick={() => onChange([...value, { field: fields.at(-1)!.key, operator: 'filled' }])}
          >
            Ajouter une condition
          </Button>
        </div>
      )}
    </section>
  );
}

/** Première valeur possible du champ visé, pour ne jamais comparer à une valeur d'un autre type. */
function firstValue(target: FormField | undefined): string | number | boolean {
  if (target?.type === 'number') return 0;
  if (target?.type === 'checkbox' || target?.type === 'confirmation') return true;
  return target?.options?.[0]?.value ?? '';
}

function withOperator(field: string, operator: string, target: FormField | undefined): Condition {
  if (operator === 'filled') return { field, operator };
  if (operator === 'in') return { field, operator, value: [firstValue(target)] };
  return { field, operator: operator as 'equals' | 'notEquals', value: firstValue(target) };
}

function ConditionValue({
  condition,
  target,
  onChange,
}: {
  condition: Condition;
  target: FormField | undefined;
  onChange: (condition: Condition) => void;
}) {
  if (condition.operator === 'filled') return null;
  if (condition.operator === 'in') {
    const { value } = condition;
    const options = target?.options;
    if (!options) return <p>{value.join(', ')}</p>;
    return (
      <FieldGroup label="Valeurs">
        {options.map((option) => (
          <Check
            key={option.value}
            type="checkbox"
            label={option.label.fr || option.value}
            checked={value.includes(option.value)}
            onChange={(event) =>
              onChange({
                ...condition,
                value: options
                  .map((item) => item.value)
                  .filter((item) =>
                    item === option.value ? event.target.checked : value.includes(item),
                  ),
              })
            }
          />
        ))}
      </FieldGroup>
    );
  }
  const set = (value: string | number | boolean) => onChange({ ...condition, value });
  const text = String(condition.value);
  if (target?.type === 'number')
    return (
      <NumberInput
        label="Valeur"
        value={condition.value as number}
        onChange={(value) => set(value ?? 0)}
      />
    );
  if (target?.type === 'checkbox' || target?.type === 'confirmation')
    return (
      <SelectField
        label="Valeur"
        value={text}
        onChange={(event) => set(event.target.value === 'true')}
      >
        <option value="true">Coché</option>
        <option value="false">Non coché</option>
      </SelectField>
    );
  if (target?.options)
    return (
      <SelectField label="Valeur" value={text} onChange={(event) => set(event.target.value)}>
        {target.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label.fr || option.value}
          </option>
        ))}
      </SelectField>
    );
  return (
    <TextField
      label="Valeur"
      type={target?.type === 'date' ? 'date' : 'text'}
      autoComplete="off"
      value={text}
      onChange={(event) => set(event.target.value)}
    />
  );
}
