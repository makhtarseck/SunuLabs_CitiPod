import { isDeepStrictEqual } from 'node:util';
import {
  type FormChanged,
  type FormField,
  formFields,
  parseFieldValue,
  type ReadingOutcome,
  visibleFields,
} from '@citipod/shared';
import { Injectable } from '@nestjs/common';
import type { FieldSource } from '#prisma/client.js';
import type { Actor } from '../../auth/principal.js';
import type { Transaction } from '../../database/scoped-database.service.js';
import {
  definitionOf,
  type Form,
  type Outcome,
  SessionForms,
  valuesOf,
} from '../forms/session-forms.service.js';
import type { Reading } from './ai-services.service.js';
import { toFieldInput } from './reading.js';

/** Sources automatiques. Une personne confirme toujours ce qu'elles proposent. */
export type AutomaticSource = Extract<
  FieldSource,
  'VOICE' | 'IDENTITY_DOCUMENT' | 'DOCUMENT_EXTRACTION' | 'EXTERNAL_SYSTEM'
>;

export interface ReadingResult {
  name: string;
  field: string | null;
  outcome: ReadingOutcome;
  /** Proposition non retenue, que l'utilisateur peut reprendre à la main. */
  proposed?: unknown;
  code?: string;
}

/**
 * Moteur commun (§4.10) : quelle que soit la source, une information devient une valeur de champ avec
 * sa source, sa confiance, sa date et son statut. Les formulaires ne connaissent que la source.
 */
@Injectable()
export class ExtractionEngine {
  constructor(private readonly forms: SessionForms) {}

  /** Répartit les informations entre les champs qui les attendent, sans toucher aux saisies. */
  async distribute(
    tx: Transaction,
    actor: Actor,
    form: Form,
    source: AutomaticSource,
    readings: readonly Reading[],
  ) {
    const byName = new Map(readings.map((item) => [item.name, item]));
    const used = new Set<string>();
    const pairs = formFields(definitionOf(form)).flatMap((field) => {
      const name = field.prefill?.find(
        (item) => item.source === source && byName.has(item.name),
      )?.name;
      if (!name) return [];
      used.add(name);
      return [{ field, reading: byName.get(name)! }];
    });
    const { outcome, results } = await this.fill(tx, actor, form, source, pairs, false);
    for (const name of byName.keys())
      if (!used.has(name)) results.push({ name, field: null, outcome: 'UNMATCHED' });
    return { outcome, results };
  }

  /** Réponse à la question d'un champ précis : elle remplace la valeur précédente. */
  answer(
    tx: Transaction,
    actor: Actor,
    form: Form,
    source: AutomaticSource,
    field: FormField,
    reading: Reading,
  ) {
    return this.fill(tx, actor, form, source, [{ field, reading }], true);
  }

  private async fill(
    tx: Transaction,
    actor: Actor,
    form: Form,
    source: AutomaticSource,
    pairs: { field: FormField; reading: Reading }[],
    replace: boolean,
  ): Promise<{ outcome: Outcome | null; results: ReadingResult[] }> {
    const definition = definitionOf(form);
    const stored = new Map(form.values.map((item) => [item.fieldKey, item]));
    const next = valuesOf(form);
    const values: FormChanged['values'] = {};
    const results: ReadingResult[] = [];

    // Dans l'ordre du formulaire : une valeur peut faire apparaître un champ qui la suit.
    for (const { field, reading } of pairs) {
      const { key } = field;
      const report = (outcome: ReadingOutcome, more: Partial<ReadingResult> = {}) =>
        results.push({ name: reading.name, field: key, outcome, ...more });
      if (!visibleFields(definition, next).some((item) => item.key === key)) {
        report('HIDDEN');
        continue;
      }
      const parsed = parseFieldValue(field, toFieldInput(field, reading.value));
      if (!parsed.ok) {
        report('INVALID', { proposed: reading.value, code: parsed.code });
        continue;
      }
      const current = stored.get(key);
      const empty = current === undefined || current.value === null;
      const pending = current?.validationStatus === 'PENDING';
      if (!empty && isDeepStrictEqual(current.value, parsed.value)) {
        report(pending ? 'FILLED' : 'KEPT');
        continue;
      }
      if (!empty && !pending && current.source !== 'DEFAULT' && !replace) {
        report('KEPT', { proposed: parsed.value });
        continue;
      }
      values[key] = await this.forms.setValue(tx, actor, form, key, {
        value: parsed.value,
        source,
        base: current?.revision ?? 0,
        confidence: reading.confidence,
        validationStatus: 'PENDING',
      });
      next[key] = parsed.value;
      report('FILLED');
    }
    return {
      outcome: Object.keys(values).length > 0 ? { data: { confirmedAt: null }, values } : null,
      results,
    };
  }
}
