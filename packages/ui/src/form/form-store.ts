import {
  type FormChanged,
  type FormField,
  formFields,
  type FormHolder,
  type FormView,
  isFileField,
  type ParsedValue,
  visibleFields,
} from '@citipod/shared';
import { ApiError } from '../api/client.js';
import { fromInput, valuesOf } from './input.js';

/** Assez court pour que l'autre suive la saisie, assez long pour ne pas envoyer chaque lettre. */
const PAUSE_MS = 500;
const RETRY_MS = 3_000;

export interface Change {
  field: string;
  value: unknown;
  baseRevision: number;
}

interface Draft {
  input: unknown;
  parsed: ParsedValue;
  saved: boolean;
  /** Le champ a été quitté : une erreur peut être montrée sans gêner la frappe. */
  left: boolean;
}

export interface FormState {
  form: FormView | null;
  drafts: Readonly<Record<string, Draft>>;
  /** `offline` : envoi retenté. `refused` : la saisie a été abandonnée, l'autre version est gardée. */
  problem: 'offline' | 'refused' | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Formulaire partagé, tel que le voit l'un des participants. Ce qui est saisi reste un brouillon
 * jusqu'à la réponse de l'API, seule à décider : une saisie n'écrase jamais un champ changé
 * entre-temps.
 */
export class FormStore {
  private current: FormState = { form: null, drafts: {}, problem: null };
  private readonly listeners = new Set<() => void>();
  private focused: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;

  constructor(
    /** Null pour un simple lecteur. */
    private readonly role: FormHolder | null,
    private readonly send: (changes: Change[]) => Promise<FormView | null>,
    private readonly reload: () => void,
  ) {}

  get state(): FormState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Version complète, lue par l'API. Une réponse en retard ne fait pas revenir en arrière. */
  receive(form: FormView | null): void {
    const known = this.current.form;
    if (form && known?.id === form.id && form.revision < known.revision) return;
    const keep = form && form.id === known?.id && form.holder === this.role;
    this.update({ form, ...(!keep && { drafts: {}, problem: null }) });
    if (keep) this.drop(this.outdated(form));
  }

  /** Texte gardé pour un champ actif, alors qu'une lecture ou la voix vient de le remplir. */
  private outdated(form: FormView): string[] {
    return Object.entries(this.current.drafts)
      .filter(
        ([key, { saved, parsed }]) =>
          saved && parsed.ok && !same(form.values[key]?.value, parsed.value),
      )
      .map(([key]) => key);
  }

  /** Changement annoncé en temps réel. Au moindre doute, tout est relu. */
  signal({ formId, revision, holder, confirmed, values }: FormChanged): void {
    const { form } = this.current;
    if (form && form.id === formId && revision <= form.revision) return;
    const keys = Object.keys(values);
    const files = form && formFields(form.definition).filter(({ type }) => isFileField(type));
    const follows =
      form?.id === formId &&
      revision === form.revision + 1 &&
      holder === form.holder &&
      confirmed === (form.confirmedAt !== null) &&
      keys.length > 0 &&
      !files?.some(({ key }) => keys.includes(key));
    if (follows) this.receive({ ...form, revision, values: { ...form.values, ...values } });
    else this.reload();
  }

  input(field: FormField, input: unknown): void {
    this.draft(field.key, { input, parsed: fromInput(field, input), saved: false, left: false });
    this.schedule(PAUSE_MS);
  }

  focus(key: string): void {
    this.focused = key;
  }

  /** Le champ est quitté : il s'enregistre aussitôt, ou montre son erreur. */
  blur(key: string): void {
    if (this.focused === key) this.focused = null;
    const draft = this.current.drafts[key];
    if (!draft) return;
    if (draft.saved) this.drop([key]);
    else {
      this.draft(key, { ...draft, left: true });
      this.schedule(0);
    }
  }

  /**
   * Attend que toute la saisie soit enregistrée, avant de passer à l'étape suivante. Échoue s'il en
   * reste : l'étape porterait sur autre chose que ce qui est à l'écran.
   */
  async settle(): Promise<void> {
    if (this.current.problem === 'refused') this.update({ problem: null });
    await this.flush();
    const { form, drafts, problem } = this.current;
    if (problem === 'offline') throw new ApiError(0, 'Le service ne répond pas');
    if (problem === 'refused')
      throw new ApiError(409, 'Votre dernière saisie n’a pas été gardée : relisez le formulaire');
    const shown = form ? visibleFields(form.definition, shownValues(this.current)) : [];
    if (shown.some(({ key }) => drafts[key]?.parsed.ok === false))
      throw new ApiError(422, 'Une réponse est à corriger avant de continuer');
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  /** Un envoi à la fois : la révision de base du suivant dépend de la réponse. */
  private async flush(): Promise<void> {
    clearTimeout(this.timer);
    while (this.sending) await this.sending;
    const batch = this.ready();
    if (batch.length === 0) return;
    this.sending = this.push(batch).finally(() => {
      this.sending = null;
    });
    await this.sending;
    // Saisi pendant l'envoi.
    if (this.current.problem !== 'offline' && this.ready().length > 0) await this.flush();
  }

  private ready(): [string, Draft][] {
    const { form, drafts } = this.current;
    if (!form || form.holder !== this.role) return [];
    const visible = new Set(
      visibleFields(form.definition, shownValues(this.current)).map(({ key }) => key),
    );
    return Object.entries(drafts).filter(
      ([key, { saved, parsed }]) => !saved && parsed.ok && visible.has(key),
    );
  }

  private async push(batch: [string, Draft][]): Promise<void> {
    const { form } = this.current;
    const changes = batch
      .map(([field, { parsed }]) => ({
        field,
        value: parsed.ok ? parsed.value : null,
        baseRevision: form?.values[field]?.revision ?? 0,
      }))
      .filter(({ field, value }) => !same(form?.values[field]?.value, value));
    const unchanged = batch.filter(([key, draft]) => this.current.drafts[key] === draft);
    try {
      if (changes.length > 0) this.receive(await this.send(changes));
      this.done(unchanged);
      if (this.current.problem) this.update({ problem: null });
    } catch (error) {
      if (error instanceof ApiError && error.temporary) {
        this.update({ problem: 'offline' });
        this.schedule(RETRY_MS);
        return;
      }
      this.drop(batch.map(([key]) => key));
      this.update({ problem: 'refused' });
      this.reload();
    }
  }

  /** Un champ encore actif garde son texte : « Awa » enregistré ne doit pas effacer l'espace tapé. */
  private done(batch: [string, Draft][]): void {
    const current = batch.filter(([key, draft]) => this.current.drafts[key] === draft);
    this.drop(current.map(([key]) => key).filter((key) => key !== this.focused));
    for (const [key, draft] of current)
      if (key === this.focused) this.draft(key, { ...draft, saved: true });
  }

  private draft(key: string, draft: Draft): void {
    this.update({ drafts: { ...this.current.drafts, [key]: draft } });
  }

  private drop(keys: readonly string[]): void {
    if (keys.length === 0) return;
    this.update({
      drafts: Object.fromEntries(
        Object.entries(this.current.drafts).filter(([key]) => !keys.includes(key)),
      ),
    });
  }

  private update(change: Partial<FormState>): void {
    this.current = { ...this.current, ...change };
    for (const listener of this.listeners) listener();
  }
}

/** Valeurs à l'écran : celles de l'API, et la saisie valable qui n'y est pas encore. */
export function shownValues({ form, drafts }: FormState): Record<string, unknown> {
  const values = form ? valuesOf(form) : {};
  for (const [key, { parsed }] of Object.entries(drafts)) if (parsed.ok) values[key] = parsed.value;
  return values;
}
