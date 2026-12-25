import { type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, useId } from 'react';
import { Icon } from './icon.js';

interface FieldProps {
  label: string;
  help?: string | undefined;
  error?: string | undefined;
  /** Origine de la valeur, par exemple « Lu sur la pièce ». */
  source?: string | undefined;
}

/** Libellé, aide et erreur, reliés au champ pour les lecteurs d'écran. */
export function Field({
  label,
  help,
  error,
  source,
  required,
  children,
}: FieldProps & {
  required: boolean | undefined;
  children: (ids: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': boolean;
  }) => ReactNode;
}) {
  const id = useId();
  const described = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="cp-field">
      <div className="cp-field__label">
        <label htmlFor={id}>
          {label}
          {required && (
            <span className="cp-field__required" aria-hidden="true">
              {' '}
              *
            </span>
          )}
        </label>
        {source && <span className="cp-field__source">{source}</span>}
      </div>
      {children({ id, 'aria-describedby': described || undefined, 'aria-invalid': !!error })}
      {help && (
        <p id={`${id}-help`} className="cp-field__help">
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="cp-field__error">
          <Icon name="error" /> {error}
        </p>
      )}
    </div>
  );
}

export function TextField({
  label,
  help,
  error,
  source,
  ...input
}: FieldProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'id'>) {
  return (
    <Field {...{ label, help, error, source }} required={input.required}>
      {(ids) => <input className="cp-input" {...input} {...ids} />}
    </Field>
  );
}

export function SelectField({
  label,
  help,
  error,
  source,
  children,
  ...select
}: FieldProps & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'>) {
  return (
    <Field {...{ label, help, error, source }} required={select.required}>
      {(ids) => (
        <span className="cp-select">
          <select className="cp-input" {...select} {...ids}>
            {children}
          </select>
          <Icon name="arrow_drop_down" />
        </span>
      )}
    </Field>
  );
}

/** Plusieurs cases ou zones pour une seule question. */
export function FieldGroup({
  label,
  help,
  error,
  required,
  children,
}: FieldProps & { required?: boolean; children: ReactNode }) {
  const id = useId();
  const described = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <fieldset className="cp-field" aria-describedby={described || undefined}>
      <legend>
        {label}
        {required && (
          <span className="cp-field__required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </legend>
      {children}
      {help && (
        <p id={`${id}-help`} className="cp-field__help">
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="cp-field__error">
          <Icon name="error" /> {error}
        </p>
      )}
    </fieldset>
  );
}

/** Case à cocher ou choix unique, avec une grande zone à toucher. */
export function Check({
  label,
  ...input
}: { label: ReactNode; type: 'checkbox' | 'radio' } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type'
>) {
  return (
    <label className="cp-check">
      <input {...input} />
      <span>{label}</span>
    </label>
  );
}
