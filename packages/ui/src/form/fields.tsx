import {
  type FormField,
  formFields,
  type FormView,
  isFileField,
  localize,
  missingFields,
  visibleFields,
} from '@citipod/shared';
import { type FocusEvent, Fragment, type ReactNode, useState } from 'react';
import { Button } from '../button.js';
import { Chip, Notice } from '../feedback.js';
import { Check, Field, FieldGroup, SelectField, TextField } from '../field.js';
import { shownValues } from './form-store.js';
import {
  type AddressInput,
  type DateInput,
  type FormContent,
  fromInput,
  pendingFields,
  toInput,
  valuesOf,
} from './input.js';
import type { SharedForm } from './use-form.js';

export interface FormLabels {
  /** Langue des libellés, avec repli en français. */
  language: string;
  yes: string;
  no: string;
  empty: string;
  choose: string;
  day: string;
  month: string;
  year: string;
  line: string;
  city: string;
  region: string;
  provided: string;
  /** Réponses lues sur une pièce ou entendues. */
  pending: {
    title: string;
    hint: string;
    /** Confirme d'un coup celles dont le moteur est sûr. */
    confirmSure: string;
    confirm: string;
    read: string;
    heard: string;
    uncertain: string;
    unconfirmed: string;
    failed: string;
  };
  /** Message pour chaque refus de `parseFieldValue`. */
  errors: { invalid: string } & Partial<Record<string, string>>;
}

/** Au-delà, une liste déroulante prend moins de place. */
const MAX_RADIOS = 4;

/** Champs modifiables. Les fichiers ne se saisissent pas : ils sont avec les pièces. */
export function FormFields({
  shared: { state, store, confirm },
  labels,
  tools,
}: {
  shared: SharedForm;
  labels: FormLabels;
  /** Autre façon de remplir un champ, sous celui-ci. */
  tools?: (field: FormField) => ReactNode;
}) {
  const { form, drafts } = state;
  if (!form) return null;
  // Une réponse en cours de correction n'est plus à confirmer.
  const pending = new Map(
    pendingFields(form)
      .filter(({ field: { key } }) => !drafts[key] || drafts[key].saved)
      .map(({ field: { key }, uncertain }) => [key, uncertain]),
  );
  const sure = [...pending].filter(([, uncertain]) => !uncertain).map(([key]) => key);
  const values = shownValues(state);
  const visible = new Set(visibleFields(form.definition, values).map(({ key }) => key));
  return (
    <div className="cp-form">
      {pending.size > 0 && (
        <Notice status="warning" title={labels.pending.title}>
          <p>{labels.pending.hint}</p>
          {sure.length > 1 && (
            <Button icon="check" disabled={confirm.busy} onClick={() => confirm.run(sure)}>
              {labels.pending.confirmSure}
            </Button>
          )}
        </Notice>
      )}
      {confirm.error && <Notice status="error" title={labels.pending.failed} />}
      {form.definition.sections.map((section) => {
        const fields = section.fields.filter(
          ({ key, type }) => visible.has(key) && !isFileField(type),
        );
        if (fields.length === 0) return null;
        const title = localize(section.title, labels.language);
        return (
          <section key={section.key} aria-label={title}>
            <h3>{title}</h3>
            <div className="cp-form__grid">
              {fields.map((field) => {
                const draft = drafts[field.key];
                const code = draft?.left && !draft.parsed.ok ? draft.parsed.code : null;
                return (
                  <div
                    key={field.key}
                    className={WIDE.has(field.type) ? 'cp-form__wide' : undefined}
                    onFocus={() => store.focus(field.key)}
                    onBlur={(event: FocusEvent) => {
                      // Passer du jour au mois, ce n'est pas quitter la date.
                      if (!event.currentTarget.contains(event.relatedTarget)) store.blur(field.key);
                    }}
                  >
                    <Editor
                      field={field}
                      labels={labels}
                      error={code ? (labels.errors[code] ?? labels.errors.invalid) : undefined}
                      input={draft ? draft.input : toInput(field, values[field.key])}
                      onInput={(input) => store.input(field, input)}
                    />
                    {pending.has(field.key) && (
                      <div className="cp-pending" data-uncertain={pending.get(field.key)}>
                        <span>
                          {form.values[field.key]?.source === 'VOICE'
                            ? labels.pending.heard
                            : labels.pending.read}
                          {pending.get(field.key) && (
                            <strong>{` ${labels.pending.uncertain}`}</strong>
                          )}
                        </span>
                        <Button
                          variant="secondary"
                          icon="check"
                          disabled={confirm.busy}
                          aria-label={`${labels.pending.confirm} : ${localize(field.label, labels.language)}`}
                          onClick={() => confirm.run([field.key])}
                        >
                          {labels.pending.confirm}
                        </Button>
                      </div>
                    )}
                    {tools?.(field)}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Essai d'un formulaire en cours de conception. Rien n'est envoyé ni gardé. */
export function FormPreview({
  definition,
  labels,
}: {
  definition: FormView['definition'];
  labels: FormLabels;
}) {
  const [inputs, setInputs] = useState<Record<string, unknown>>({});
  const parsed = (field: FormField) =>
    field.key in inputs
      ? fromInput(field, inputs[field.key])
      : { ok: true as const, value: field.defaultValue };
  const values = Object.fromEntries(
    formFields(definition).flatMap((field) => {
      const result = parsed(field);
      return result.ok ? [[field.key, result.value]] : [];
    }),
  );
  const visible = new Set(visibleFields(definition, values).map(({ key }) => key));
  return (
    <div className="cp-form">
      {definition.sections.map((section) => (
        <section key={section.key}>
          <h3>{localize(section.title, labels.language)}</h3>
          <div className="cp-form__grid">
            {section.fields
              .filter(({ key }) => visible.has(key))
              .map((field) => {
                if (isFileField(field.type))
                  return (
                    <p key={field.key} className="cp-form__wide">
                      {localize(field.label, labels.language)} (pièce à fournir)
                    </p>
                  );
                const result = parsed(field);
                return (
                  <div
                    key={field.key}
                    className={WIDE.has(field.type) ? 'cp-form__wide' : undefined}
                  >
                    <Editor
                      field={field}
                      labels={labels}
                      error={
                        result.ok
                          ? undefined
                          : (labels.errors[result.code] ?? labels.errors.invalid)
                      }
                      input={inputs[field.key] ?? toInput(field, field.defaultValue)}
                      onInput={(input) =>
                        setInputs((previous) => ({ ...previous, [field.key]: input }))
                      }
                    />
                  </div>
                );
              })}
          </div>
        </section>
      ))}
    </div>
  );
}

const WIDE = new Set<FormField['type']>(['address', 'multiselect', 'checkbox', 'confirmation']);

function Editor({
  field,
  labels,
  error,
  input,
  onInput,
}: {
  field: FormField;
  labels: FormLabels;
  error: string | undefined;
  input: unknown;
  onInput: (input: unknown) => void;
}) {
  const text = (value: NonNullable<FormField['help']>) => localize(value, labels.language);
  const common = {
    label: text(field.label),
    help: field.help && text(field.help),
    error,
    required: field.required,
  };
  const options = field.options ?? [];
  switch (field.type) {
    case 'date':
      return <DateField {...common} labels={labels} value={input as DateInput} onInput={onInput} />;
    case 'address': {
      const address = input as AddressInput;
      return (
        <FieldGroup {...common}>
          <div className="cp-form__grid">
            {(['line', 'city', 'region'] as const).map((part) => (
              <TextField
                key={part}
                label={labels[part]}
                value={address[part]}
                autoComplete="off"
                onChange={(event) => onInput({ ...address, [part]: event.target.value })}
              />
            ))}
          </div>
        </FieldGroup>
      );
    }
    case 'select':
      if (options.length > MAX_RADIOS)
        return (
          <SelectField
            {...common}
            value={input as string}
            onChange={(event) => onInput(event.target.value)}
          >
            <option value="">{labels.choose}</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {text(option.label)}
              </option>
            ))}
          </SelectField>
        );
      return (
        <FieldGroup {...common}>
          {options.map((option) => (
            <Check
              key={option.value}
              type="radio"
              name={field.key}
              label={text(option.label)}
              checked={input === option.value}
              onChange={() => onInput(option.value)}
            />
          ))}
        </FieldGroup>
      );
    case 'multiselect': {
      const chosen = input as string[];
      return (
        <FieldGroup {...common}>
          {options.map(({ value, label }) => (
            <Check
              key={value}
              type="checkbox"
              label={text(label)}
              checked={chosen.includes(value)}
              onChange={(event) =>
                onInput(
                  event.target.checked
                    ? [...chosen, value]
                    : chosen.filter((item) => item !== value),
                )
              }
            />
          ))}
        </FieldGroup>
      );
    }
    case 'checkbox':
    case 'confirmation':
      return (
        <Check
          type="checkbox"
          label={
            <>
              {common.label}
              {field.required && (
                <span className="cp-field__required" aria-hidden="true">
                  {' '}
                  *
                </span>
              )}
            </>
          }
          required={field.required}
          checked={input as boolean}
          onChange={(event) => onInput(event.target.checked)}
        />
      );
    default:
      return (
        <TextField
          {...common}
          value={input as string}
          // Les données d'un citoyen ne doivent pas être proposées au suivant.
          autoComplete="off"
          inputMode={KEYBOARDS[field.type] ?? 'text'}
          onChange={(event) => onInput(event.target.value)}
        />
      );
  }
}

const KEYBOARDS: Partial<Record<FormField['type'], 'decimal' | 'tel' | 'email'>> = {
  number: 'decimal',
  phone: 'tel',
  email: 'email',
};

function months(language: string): string[] {
  // Le navigateur ne connaît pas forcément les mois en wolof.
  const format = new Intl.DateTimeFormat(language === 'en' ? 'en' : 'fr', {
    month: 'long',
    timeZone: 'UTC',
  });
  return Array.from({ length: 12 }, (_, index) => format.format(Date.UTC(2000, index, 1)));
}

/** Jour, mois en toutes lettres et année : sans confusion entre 05/12 et 12/05. */
function DateField({
  labels,
  value,
  onInput,
  ...common
}: {
  label: string;
  help: string | undefined;
  error: string | undefined;
  required: boolean;
  labels: FormLabels;
  value: DateInput;
  onInput: (input: DateInput) => void;
}) {
  const digits = (text: string) => text.replace(/\D/g, '');
  const month = value.month.replace(/^0/, '');
  return (
    <FieldGroup {...common}>
      <div className="cp-date">
        <Field label={labels.day} required={false}>
          {(ids) => (
            <input
              className="cp-input"
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              value={value.day}
              onChange={(event) => onInput({ ...value, day: digits(event.target.value) })}
              {...ids}
            />
          )}
        </Field>
        <SelectField
          label={labels.month}
          value={month}
          onChange={(event) => onInput({ ...value, month: event.target.value })}
        >
          <option value="">–</option>
          {months(labels.language).map((name, index) => (
            <option key={name} value={index + 1}>
              {name}
            </option>
          ))}
        </SelectField>
        <Field label={labels.year} required={false}>
          {(ids) => (
            <input
              className="cp-input"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={value.year}
              onChange={(event) => onInput({ ...value, year: digits(event.target.value) })}
              {...ids}
            />
          )}
        </Field>
      </div>
    </FieldGroup>
  );
}

/** Valeur lisible, pour un récapitulatif. Null si le champ est vide. */
export function formatValue(field: FormField, value: unknown, labels: FormLabels): string | null {
  if (value === undefined || value === null) return null;
  const optionLabel = (code: unknown) => {
    const option = field.options?.find((item) => item.value === code);
    return option ? localize(option.label, labels.language) : String(code);
  };
  switch (field.type) {
    case 'date': {
      const [year, month, day] = String(value).split('-');
      return `${Number(day)} ${months(labels.language)[Number(month) - 1]} ${year}`;
    }
    case 'address': {
      const { line, city, region } = value as Partial<AddressInput>;
      return [line, city, region].filter(Boolean).join(', ');
    }
    case 'select':
      return optionLabel(value);
    case 'multiselect':
      return (value as unknown[]).map(optionLabel).join(', ');
    case 'checkbox':
    case 'confirmation':
      return value ? labels.yes : labels.no;
    case 'document':
    case 'photo':
      return labels.provided;
    default:
      return String(value);
  }
}

/** Contenu du formulaire, pour qui ne saisit pas : l'autre participant, un invité, la relecture. */
export function FormSummary({ form, labels }: { form: FormContent; labels: FormLabels }) {
  const values = valuesOf(form);
  const visible = new Set(visibleFields(form.definition, values).map(({ key }) => key));
  const missing = new Set(missingFields(form.definition, values));
  const pending = new Set(pendingFields(form).map(({ field }) => field.key));
  return (
    <div className="cp-form">
      {form.definition.sections.map((section) => {
        const fields = section.fields.filter(({ key }) => visible.has(key));
        if (fields.length === 0) return null;
        const title = localize(section.title, labels.language);
        return (
          <section key={section.key} aria-label={title}>
            <h3>{title}</h3>
            <dl className="cp-summary">
              {fields.map((field) => {
                const value = formatValue(field, values[field.key], labels);
                return (
                  <Fragment key={field.key}>
                    <dt>{localize(field.label, labels.language)}</dt>
                    <dd data-missing={missing.has(field.key) || undefined}>
                      {value ?? (missing.has(field.key) ? labels.empty : '–')}
                      {pending.has(field.key) && (
                        <>
                          {' '}
                          <Chip status="warning">{labels.pending.unconfirmed}</Chip>
                        </>
                      )}
                    </dd>
                  </Fragment>
                );
              })}
            </dl>
          </section>
        );
      })}
    </div>
  );
}

export interface ExpectedFile {
  kind: 'FIELD' | 'SUPPORTING';
  code: string;
  label: string;
  mandatory: boolean;
  /** Une photo se prend à la caméra, pas au scanner. */
  photo: boolean;
  attachmentId: string | null;
}

/** Pièces attendues : justificatifs du service, puis champs « fichier » du formulaire. */
export function expectedFiles(form: FormView, language: string): ExpectedFile[] {
  const { requiredDocuments, attachments } = form.case;
  const find = (kind: string, code: string) =>
    attachments.find((item) => item.kind === kind && item.code === code)?.id ?? null;
  return [
    ...requiredDocuments.map(({ code, label, mandatory }) => ({
      kind: 'SUPPORTING' as const,
      code,
      label: localize(label, language),
      mandatory,
      photo: false,
      attachmentId: find('SUPPORTING', code),
    })),
    ...visibleFields(form.definition, valuesOf(form))
      .filter(({ type }) => isFileField(type))
      .map(({ key, label, required, type }) => ({
        kind: 'FIELD' as const,
        code: key,
        label: localize(label, language),
        mandatory: required,
        photo: type === 'photo',
        attachmentId: find('FIELD', key),
      })),
  ];
}

export function FileList({
  files,
  labels,
  children,
}: {
  files: readonly ExpectedFile[];
  labels: { provided: string; missing: string; optional: string };
  /** Actions possibles sur une pièce. */
  children?: (file: ExpectedFile) => ReactNode;
}) {
  return (
    <ul className="cp-files">
      {files.map((file) => (
        <li key={`${file.kind}-${file.code}`} data-provided={file.attachmentId !== null}>
          <span>
            <strong>{file.label}</strong>
            {file.attachmentId
              ? labels.provided
              : file.mandatory
                ? labels.missing
                : labels.optional}
          </span>
          {children?.(file)}
        </li>
      ))}
    </ul>
  );
}
