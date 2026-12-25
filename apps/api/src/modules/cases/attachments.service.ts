import { createHash, randomUUID } from 'node:crypto';
import { type AttachmentType, isFileField, visibleFields } from '@citipod/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Attachment } from '#prisma/client.js';
import type { Actor } from '../../auth/principal.js';
import type { StoredFile } from '../../common/files.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  definitionOf,
  EDITABLE,
  type Form,
  type Party,
  SessionForms,
  valuesOf,
} from '../forms/session-forms.service.js';
import { requireState } from '../sessions/session-engine.service.js';
import { detectType, requiredDocuments, storagePrefix } from './case-policy.js';

/** Champ `document` ou `photo` du formulaire, ou justificatif demandé par le service. */
export interface Target {
  kind: Attachment['kind'];
  code: string;
}

/** Pièces du dossier en cours (§4.12). Le fichier va dans S3, la base n'en garde que l'empreinte. */
@Injectable()
export class Attachments {
  private readonly logger = new Logger(Attachments.name);

  constructor(
    private readonly db: ScopedDatabase,
    private readonly storage: StorageService,
    private readonly forms: SessionForms,
    private readonly audit: AuditService,
  ) {}

  /**
   * Dépose une pièce, ou remplace la précédente. Un envoi répété est sans effet. `sessionId` : la
   * pièce n'a de sens que dans cette session, et ne doit pas aller au citoyen suivant.
   */
  async put(actor: Actor, target: Target, content: Buffer, sessionId?: string) {
    if (content.length === 0) throw new BadRequestException('Fichier vide');
    const contentType = detectType(content);
    if (!contentType) throw new UnsupportedMediaTypeException('Formats acceptés : PDF, JPEG, PNG');
    const sha256 = createHash('sha256').update(content).digest('hex');

    // Contrôle avant l'envoi au stockage, puis de nouveau sous verrou.
    const { caseId } = await this.db.asSystem(async (tx) => {
      const session = await this.forms.session(tx, actor, 'terminal');
      if (sessionId && session.id !== sessionId) throw otherSession();
      requireState(session, ...EDITABLE);
      const form = await this.forms.required(tx, session);
      assertExpected(form, target, contentType);
      return form;
    });
    const id = randomUUID();
    const storageKey = storagePrefix(caseId) + id;
    await this.storage.put(storageKey, content, contentType);

    let replaced: string | undefined;
    try {
      return await this.forms.fill(actor, 'terminal', async (tx, session, form) => {
        if (sessionId && session.id !== sessionId) throw otherSession();
        if (form.caseId !== caseId)
          throw new ConflictException('Un autre formulaire vient d’être ouvert');
        assertExpected(form, target, contentType);
        const previous = find(form, target);
        if (previous?.sha256 === sha256) return null;
        if (previous) await tx.attachment.delete({ where: { id: previous.id } });
        await tx.attachment.create({
          data: {
            ...target,
            id,
            administrationId: form.administrationId,
            caseId,
            storageKey,
            contentType,
            sizeBytes: content.length,
            sha256,
          },
          select: { id: true },
        });
        replaced = previous?.storageKey;
        return this.record(tx, actor, form, target, 'case.document_added', id);
      });
    } finally {
      // Seule la base dit ce qui a été gardé : une étape suivante a pu échouer après elle.
      const kept = await this.db
        .asSystem((tx) => tx.attachment.count({ where: { id } }))
        .catch(() => null);
      if (kept === 0) await this.discard(storageKey);
      if (kept === 1 && replaced) await this.discard(replaced);
    }
  }

  /** Retire une pièce illisible ou déposée par erreur. */
  async remove(actor: Actor, as: 'terminal' | 'operator', id: string) {
    let unused: string | undefined;
    const result = await this.forms.fill(actor, as, async (tx, _session, form) => {
      const found = form.case.attachments.find((item) => item.id === id);
      if (!found) throw notFound();
      await tx.attachment.delete({ where: { id } });
      unused = found.storageKey;
      return this.record(tx, actor, form, found, 'case.document_removed', null);
    });
    if (unused) await this.discard(unused);
    return result;
  }

  /** Pièce du dossier affiché dans la session. */
  async read(actor: Actor, as: Party, id: string): Promise<StoredFile> {
    const found = await this.db.asSystem(async (tx) => {
      const form = await this.forms.required(tx, await this.forms.session(tx, actor, as));
      return form.case.attachments.find((item) => item.id === id);
    });
    if (!found) throw notFound();
    return this.load(found);
  }

  async load({ storageKey, sha256, contentType, code }: Attachment): Promise<StoredFile> {
    const content = await this.storage.get(storageKey);
    if (createHash('sha256').update(content).digest('hex') !== sha256)
      throw new InternalServerErrorException('Pièce altérée dans le stockage');
    return { content, contentType, name: `${code}.${EXTENSIONS[contentType as AttachmentType]}` };
  }

  /** Met à jour le champ concerné, et annule l'accord du citoyen : le contenu a changé. */
  private async record(
    tx: Transaction,
    actor: Actor,
    form: Form,
    { kind, code }: Target,
    action: string,
    id: string | null,
  ) {
    await this.audit.record(tx, actor, {
      action,
      resourceType: 'Case',
      resourceId: form.caseId,
      administrationId: form.administrationId,
      metadata: { kind, code },
    });
    const data = { confirmedAt: null };
    if (kind !== 'FIELD') return { data };
    const base = form.values.find((item) => item.fieldKey === code)?.revision ?? 0;
    const source = actor.principal.kind === 'terminal' ? 'CITIZEN' : 'OPERATOR';
    const saved = await this.forms.setValue(tx, actor, form, code, { value: id, source, base });
    return { data, values: { [code]: saved } };
  }

  /** Un échec n'annule pas l'opération : le fichier partira avec le reste du dossier. */
  private async discard(key: string): Promise<void> {
    await this.storage.remove(key).catch(() => this.logger.warn('Fichier inutile non supprimé'));
  }
}

const EXTENSIONS: Record<AttachmentType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

const find = (form: Form, { kind, code }: Target) =>
  form.case.attachments.find((item) => item.kind === kind && item.code === code);

const notFound = () => new NotFoundException('Pièce introuvable');

const otherSession = () => new ConflictException('La session a changé');

/** Refuse une pièce que le dossier n'attend pas. */
export function assertExpected(
  form: Form,
  { kind, code }: Target,
  contentType: AttachmentType,
): void {
  if (kind === 'SUPPORTING') {
    const expected = requiredDocuments(form.formVersion.template.service);
    if (!expected.some((item) => item.code === code))
      throw new NotFoundException('Ce justificatif n’est pas demandé');
    return;
  }
  const field = visibleFields(definitionOf(form), valuesOf(form)).find((item) => item.key === code);
  if (!field || !isFileField(field.type))
    throw new NotFoundException('Ce champ n’attend pas de fichier');
  if (field.type === 'photo' && contentType === 'application/pdf')
    throw new UnsupportedMediaTypeException('Formats acceptés : JPEG, PNG');
}
