import {
  type LanguageCode,
  type LocalizedText,
  meSchema,
  pageOf,
  type Schema,
} from '@citipod/shared';
import {
  type ApiClient,
  type ApiError,
  Button,
  Dialog,
  FieldGroup,
  Notice,
  type Resource,
  TextField,
  useResource,
} from '@citipod/ui';
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from 'react';
import { useBlocker } from 'react-router';

/** Affiche une ressource. Pendant une panne, la dernière valeur connue reste à l'écran. */
export function Loaded<T>({
  resource: { data, error, reload },
  loading,
  children,
}: {
  resource: Resource<T>;
  loading: string;
  children: (data: T) => ReactNode;
}) {
  if (data !== undefined)
    return (
      <>
        {error && <Notice status="warning" title="Affichage non actualisé" />}
        {children(data)}
      </>
    );
  if (!error) return <p role="status">{loading}</p>;
  return (
    <Notice status="error" title={error.message}>
      <Button variant="secondary" onClick={reload}>
        Réessayer
      </Button>
    </Notice>
  );
}

/** Lit toutes les pages : réservé aux listes de configuration, qui restent courtes. */
export async function readAll<T>(
  api: ApiClient,
  path: string,
  item: Schema<T>,
  signal: AbortSignal,
): Promise<T[]> {
  const schema = pageOf(item);
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '100', ...(cursor && { cursor }) });
    const page: { items: T[]; nextCursor: string | null } = await api.get(
      `${path}?${query}`,
      schema,
      signal,
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

/** Lit une liste complète. `item` doit être stable. */
export function useAll<T>(path: string, item: Schema<T>): Resource<T[]> {
  return useResource(
    useCallback(
      (api: ApiClient, signal: AbortSignal) => readAll(api, path, item, signal),
      [path, item],
    ),
  );
}

const loadMe = (api: ApiClient, signal: AbortSignal) => api.get('/v1/access/me', meSchema, signal);
/** Compte connecté : son rattachement dit ce qu'il peut gérer. */
export const useMe = () => useResource(loadMe);

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Recherche sans tenir compte des accents ni de la casse. */
export const matches = (search: string, ...texts: (string | null | undefined)[]) =>
  texts.some((text) => text && plain(text).includes(plain(search.trim())));

/** Code proposé à partir d'un nom : « Extrait de naissance » donne extrait-de-naissance. */
export const codeOf = (name: string, max = 40) =>
  plain(name)
    .replace(/œ/g, 'oe')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '');

/** Complète un code déjà pris : adresse, adresse-2, adresse-3. */
export function freeCode(wanted: string, taken: readonly string[], separator = '-'): string {
  let code = wanted;
  for (let n = 2; taken.includes(code); n++) code = `${wanted}${separator}${n}`;
  return code;
}

export const byName = <T,>(items: readonly T[], name: (item: T) => string): T[] =>
  [...items].sort((a, b) => name(a).localeCompare(name(b), 'fr', { numeric: true }));

/** Champs changés, pour ne pas écraser ce qu'un collègue vient de modifier ailleurs. */
export function changes<T extends object>(before: T, after: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([name, value]) => JSON.stringify(value) !== JSON.stringify(before[name as keyof T]),
    ),
  ) as Partial<T>;
}

export const LANGUAGE_NAMES: Record<LanguageCode, string> = {
  fr: 'Français',
  wo: 'Wolof',
  en: 'Anglais',
};
const LANGUAGES = Object.keys(LANGUAGE_NAMES) as LanguageCode[];

/** Un nombre à lire de loin, dans une liste `dl.tiles`. */
export function Tile({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="tile">
      <dt>{label}</dt>
      <dd>
        <strong>{children}</strong>
        {note && <span className="desk__note">{note}</span>}
      </dd>
    </div>
  );
}

/** Texte en trois langues. Le français sert de repli pour les deux autres. */
export function LocalizedField({
  label,
  help,
  error,
  value,
  maxLength = 200,
  required = false,
  onChange,
}: {
  label: string;
  help?: string;
  error?: string | undefined;
  value: LocalizedText | null | undefined;
  maxLength?: number;
  required?: boolean;
  /** Indéfini quand tout est vide. */
  onChange: (value: LocalizedText | undefined) => void;
}) {
  const change = (language: LanguageCode, text: string) => {
    const texts = { ...value, [language]: text };
    const next: LocalizedText = {
      fr: texts.fr ?? '',
      ...(texts.wo && { wo: texts.wo }),
      ...(texts.en && { en: texts.en }),
    };
    onChange(next.fr || next.wo || next.en ? next : undefined);
  };
  return (
    <FieldGroup {...{ label, help, error, required }}>
      <div className="cp-form__grid">
        {LANGUAGES.map((language) => (
          <TextField
            key={language}
            label={LANGUAGE_NAMES[language]}
            lang={language}
            autoComplete="off"
            required={required && language === 'fr'}
            maxLength={maxLength}
            value={value?.[language] ?? ''}
            onChange={(event) => change(language, event.target.value)}
          />
        ))}
      </div>
    </FieldGroup>
  );
}

/** Fenêtre de saisie ou de confirmation. La touche Entrée valide. */
export function FormDialog({
  title,
  submit,
  danger = false,
  ready = true,
  action: { busy, error },
  onSubmit,
  onCancel,
  children,
}: {
  title: string;
  submit: string;
  danger?: boolean;
  /** Faux tant que la saisie est incomplète. */
  ready?: boolean;
  action: { busy: boolean; error: ApiError | undefined };
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (ready) onSubmit();
  };
  return (
    <Dialog
      title={title}
      onCancel={onCancel}
      actions={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Annuler
          </Button>
          <Button
            type="submit"
            form={id}
            variant={danger ? 'danger' : 'primary'}
            disabled={busy || !ready}
          >
            {submit}
          </Button>
        </>
      }
    >
      <form id={id} className="desk__form" noValidate onSubmit={send}>
        {children}
        {error && <Notice status="error" title={error.message} />}
      </form>
    </Dialog>
  );
}

/** Secret affiché une seule fois. Échap ne ferme pas la fenêtre : il serait perdu. */
export function SecretDialog({
  title,
  values,
  onClose,
  children,
}: {
  title: string;
  values: Record<string, string>;
  onClose: () => void;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <Dialog title={title} actions={<Button onClick={onClose}>C’est noté</Button>}>
      <Notice status="warning" title="À noter maintenant">
        Ces informations ne seront plus jamais affichées.
      </Notice>
      <dl className="desk__secrets">
        {Object.entries(values).map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <span className="cp-reference">{value}</span>
              <Button
                variant="secondary"
                icon="content_copy"
                aria-label={`Copier : ${name}`}
                onClick={() =>
                  void navigator.clipboard.writeText(value).then(
                    () => setCopied(name),
                    () => setCopied(null),
                  )
                }
              >
                {copied === name ? 'Copié' : 'Copier'}
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      {children}
    </Dialog>
  );
}

/** À passer à la navigation qui suit un enregistrement : plus rien n'est à perdre. */
export const SAVED = { state: { saved: true } };

/** Demande confirmation avant de quitter une page dont la saisie n'est pas enregistrée. */
export function LeaveGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      currentLocation.pathname !== nextLocation.pathname &&
      !(nextLocation.state as { saved?: boolean } | null)?.saved,
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (blocker.state !== 'blocked') return null;
  return (
    <Dialog
      title="Quitter sans enregistrer ?"
      onCancel={() => blocker.reset()}
      actions={
        <>
          <Button variant="danger" onClick={() => blocker.proceed()}>
            Quitter sans enregistrer
          </Button>
          <Button onClick={() => blocker.reset()}>Continuer la saisie</Button>
        </>
      }
    >
      <p>Vos modifications seront perdues.</p>
    </Dialog>
  );
}
