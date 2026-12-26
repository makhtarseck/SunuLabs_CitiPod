import { DOCUMENT_TYPES, isEditableCase, isReadable, visibleFields } from '@citipod/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { z } from 'zod';
import type { Session } from '#prisma/client.js';
import type { Actor } from '../../auth/principal.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Attachments } from '../cases/attachments.service.js';
import {
  definitionOf,
  EDITABLE,
  type Form,
  type Party,
  SessionForms,
  valuesOf,
} from '../forms/session-forms.service.js';
import { requireState } from '../sessions/session-engine.service.js';
import { AiServices } from './ai-services.service.js';
import {
  type AutomaticSource,
  ExtractionEngine,
  type ReadingResult,
} from './extraction-engine.service.js';
import { detectAudio } from './reading.js';

export const readDocumentSchema = z.strictObject({
  attachmentId: z.uuid(),
  documentType: z.enum(DOCUMENT_TYPES),
});
export const voiceSchema = z.strictObject({ enabled: z.boolean() });
export const hearSchema = z.strictObject({ field: z.string().min(1).max(40).optional() });

/**
 * Lecture des pièces et saisie vocale pendant une session (§4.8, §4.9). Les moteurs sont appelés hors
 * de toute transaction ; la situation est donc contrôlée de nouveau avant d'écrire.
 */
@Injectable()
export class SessionExtraction {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly forms: SessionForms,
    private readonly attachments: Attachments,
    private readonly engine: ExtractionEngine,
    private readonly ai: AiServices,
    private readonly audit: AuditService,
  ) {}

  /** L'opérateur fait lire une pièce du dossier. Ce n'est pas une vérification d'identité. */
  async readDocument(
    actor: Actor,
    { attachmentId, documentType }: z.infer<typeof readDocumentSchema>,
  ) {
    const { attachment } = await this.check(actor, 'operator', (form) => ({
      attachment: attachmentOf(form, attachmentId),
    }));
    const file = await this.attachments.load(attachment);
    const read = await this.ai.readDocument(file.content, file.contentType, documentType);

    const source = documentType === 'OTHER' ? 'DOCUMENT_EXTRACTION' : 'IDENTITY_DOCUMENT';
    let results: ReadingResult[] = [];
    const { form } = await this.forms.fill(actor, 'operator', async (tx, _session, current) => {
      attachmentOf(current, attachmentId);
      const done = await this.engine.distribute(tx, actor, current, source, read.readings);
      results = done.results;
      await this.trace(tx, actor, current, source, results);
      return done.outcome;
    });
    return { form, simulated: read.simulated, results };
  }

  /** L'opérateur autorise ou coupe la saisie vocale. */
  async setVoice(actor: Actor, enabled: boolean): Promise<void> {
    await this.forms.change(actor, 'operator', async (tx, session, form) => {
      if (enabled) requireState(session, ...EDITABLE);
      if (form.voiceEnabled === enabled) return null;
      await this.audit.record(tx, actor, {
        action: enabled ? 'form.voice_enabled' : 'form.voice_disabled',
        resourceType: 'FormInstance',
        resourceId: form.id,
        administrationId: form.administrationId,
      });
      return { data: { voiceEnabled: enabled } };
    });
  }

  /**
   * Le citoyen parle. Avec `key`, il répond à la question d'un champ (mode dirigé) ; sans, il donne
   * plusieurs informations d'un coup (mode conversationnel). L'audio n'est jamais enregistré.
   */
  async hear(actor: Actor, audio: Buffer, key?: string) {
    const contentType = detectAudio(audio);
    if (!contentType) throw new UnsupportedMediaTypeException('Formats acceptés : WebM, Ogg, WAV');
    const asked = await this.check(actor, 'terminal', (form, { language }) => {
      assertListening(form);
      return { formId: form.id, language, field: key === undefined ? null : fieldOf(form, key) };
    });
    const { field, language } = asked;
    const heard = await this.ai.understand(
      audio,
      contentType,
      language,
      field
        ? {
            type: field.type,
            options: (field.options ?? []).map(({ value, label }) => ({
              value,
              label: label[language] ?? label.fr,
            })),
          }
        : undefined,
    );

    let results: ReadingResult[] = [];
    const { form } = await this.forms.fill(actor, 'terminal', async (tx, _session, current) => {
      if (current.id !== asked.formId)
        throw new ConflictException('Un autre formulaire vient d’être ouvert');
      assertListening(current);
      const source = 'VOICE';
      const [reading] = heard.readings;
      const done = !field
        ? await this.engine.distribute(tx, actor, current, source, heard.readings)
        : reading
          ? await this.engine.answer(tx, actor, current, source, field, reading)
          : { outcome: null, results: [] };
      results = done.results;
      await this.trace(tx, actor, current, source, results);
      return done.outcome;
    });
    return { form, simulated: heard.simulated, text: heard.text, results };
  }

  /** Question d'un champ, lue au citoyen dans sa langue, ou en français à défaut. */
  async question(actor: Actor, key: string): Promise<Buffer> {
    const { text, language } = await this.db.asSystem(async (tx) => {
      const session = await this.forms.session(tx, actor, 'terminal');
      const { voicePrompt, label } = visibleField(await this.forms.required(tx, session), key);
      const spoken = voicePrompt ?? label;
      const translated = spoken[session.language];
      return translated
        ? { text: translated, language: session.language }
        : { text: spoken.fr, language: 'fr' };
    });
    return this.ai.speak(text, language);
  }

  /** Premier contrôle, avant de faire travailler un moteur pour rien. */
  private check<T>(actor: Actor, as: Party, work: (form: Form, session: Session) => T): Promise<T> {
    return this.db.asSystem(async (tx) => {
      const session = await this.forms.session(tx, actor, as);
      requireState(session, ...EDITABLE);
      const form = await this.forms.required(tx, session);
      if (!isEditableCase(form.case.status))
        throw new ConflictException('Le dossier est déjà déposé');
      return work(form, session);
    });
  }

  private trace(
    tx: Transaction,
    actor: Actor,
    form: Form,
    source: AutomaticSource,
    results: ReadingResult[],
  ) {
    return this.audit.record(tx, actor, {
      action: 'form.extracted',
      resourceType: 'FormInstance',
      resourceId: form.id,
      administrationId: form.administrationId,
      metadata: { source, filled: results.filter((item) => item.outcome === 'FILLED').length },
    });
  }
}

function attachmentOf(form: Form, id: string) {
  const found = form.case.attachments.find((item) => item.id === id);
  if (!found) throw new NotFoundException('Pièce introuvable');
  return found;
}

/** La voix est une saisie du citoyen : elle suit les mêmes règles que son clavier. */
function assertListening(form: Form): void {
  if (!form.voiceEnabled) throw new ConflictException('La saisie vocale n’est pas activée');
  if (form.holder !== 'CITIZEN')
    throw new ConflictException('L’opérateur a le contrôle du formulaire');
}

function visibleField(form: Form, key: string) {
  const field = visibleFields(definitionOf(form), valuesOf(form)).find((item) => item.key === key);
  if (!field) throw new NotFoundException('Champ introuvable');
  return field;
}

function fieldOf(form: Form, key: string) {
  const field = visibleField(form, key);
  if (!isReadable(field.type))
    throw new BadRequestException('Ce champ ne se remplit pas par la voix');
  return field;
}
