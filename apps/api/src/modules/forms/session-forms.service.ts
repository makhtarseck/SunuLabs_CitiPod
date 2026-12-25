import { isDeepStrictEqual } from 'node:util';
import {
  EDITABLE_CASE_STATUSES,
  type FormChanged,
  type FormDefinition,
  formFields,
  type FormHolder,
  isAssisted,
  isEditableCase,
  isFileField,
  missingFields,
  parseFieldValue,
  visibleFields,
  WS_EVENTS,
} from '@citipod/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { type FieldSource, Prisma, type Session, type ValidationStatus } from '#prisma/client.js';
import { type Actor, staffId, terminalId } from '../../auth/principal.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { RealtimeGateway, terminalRoom, userRoom } from '../../realtime/realtime.gateway.js';
import { AuditService } from '../audit/audit.service.js';
import { missingDocuments, newReference, requiredDocuments } from '../cases/case-policy.js';
import { requireState, SessionEngine, type Unit } from '../sessions/session-engine.service.js';

export const openFormSchema = z.strictObject({ templateId: z.uuid() });
export const holderSchema = z.strictObject({ holder: z.enum(['CITIZEN', 'OPERATOR']) });
export const confirmSchema = z.strictObject({ revision: z.number().int().positive() });
export const writeSchema = z.strictObject({
  changes: z
    .array(
      z.strictObject({
        field: z.string().min(1).max(40),
        /** Null pour vider le champ. */
        value: z.unknown(),
        /** Révision du champ connue du client ; 0 s'il n'a encore jamais été rempli. */
        baseRevision: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(50)
    .refine((list) => new Set(list.map((item) => item.field)).size === list.length, 'doublon'),
});
/** Valeurs extraites que la personne a relues, avec la révision qu'elle avait sous les yeux. */
export const validateSchema = z.strictObject({
  fields: z
    .array(
      z.strictObject({
        field: z.string().min(1).max(40),
        revision: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(100),
});
export type Reviewed = z.infer<typeof validateSchema>['fields'];
export type Changes = z.infer<typeof writeSchema>['changes'];
export type Party = 'terminal' | 'operator' | 'guest';

const FORM = {
  formVersion: { include: { template: { include: { service: true } } } },
  values: true,
  case: { include: { attachments: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } },
} as const satisfies Prisma.FormInstanceInclude;
export type Form = Prisma.FormInstanceGetPayload<{ include: typeof FORM }>;

export const EDITABLE = ['FORM_ACTIVE', 'DATA_COLLECTION'] as const;

/**
 * Formulaire partagé d'une session (§4.7). Un seul détenteur saisit à la fois, et chaque champ a
 * sa révision : une modification fondée sur une valeur périmée est refusée, jamais écrasée.
 * Une saisie ne verrouille que son formulaire ; seules les étapes passent par le moteur de session.
 */
@Injectable()
export class SessionForms {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly engine: SessionEngine,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  // --- Lecture ------------------------------------------------------------

  view(actor: Actor, as: Party) {
    return this.db.asSystem(async (tx) => {
      const session = await this.session(tx, actor, as);
      const form = await this.current(tx, session);
      return { form: form && describe(form) };
    });
  }

  /** Formulaires publiés pour le service de la session. */
  available(actor: Actor) {
    return this.db.asSystem(async (tx) => {
      const { serviceId } = await this.session(tx, actor, 'operator');
      if (!serviceId) return [];
      const versions = await tx.formVersion.findMany({
        where: { status: 'PUBLISHED', template: { serviceId } },
        select: { version: true, template: { select: { id: true, code: true, name: true } } },
        orderBy: { templateId: 'asc' },
      });
      return versions.map(({ version, template }) => ({ ...template, version }));
    });
  }

  /** Dernières modifications, avec leur source et leur auteur. */
  history(actor: Actor) {
    return this.db.asSystem(async (tx) => {
      const form = await this.required(tx, await this.session(tx, actor, 'operator'));
      const changes = await tx.fieldChange.findMany({
        where: { formInstanceId: form.id },
        orderBy: { id: 'desc' },
        take: 200,
      });
      const ids = [...new Set(changes.flatMap((change) => change.actorId ?? []))];
      const staff = await tx.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, displayName: true },
      });
      const names = new Map(staff.map((user) => [user.id, user.displayName]));
      return changes.map(
        ({ fieldKey, value, source, confidence, revision, createdAt, actorId }) => ({
          field: fieldKey,
          value,
          source,
          confidence: confidence?.toNumber() ?? null,
          revision,
          at: createdAt,
          by: (actorId && names.get(actorId)) ?? null,
        }),
      );
    });
  }

  // --- Étapes, décidées par l'opérateur -----------------------------------

  /** Ouvre un formulaire, ou retrouve celui commencé avant un transfert. */
  open(actor: Actor, templateId: string) {
    return this.engine.run(actor, async (unit) => {
      const { tx } = unit;
      const session = await this.session(tx, actor, 'operator');
      requireState(session, 'CONNECTED', ...EDITABLE, 'DOCUMENT_DELIVERY');
      const started = await tx.formInstance.findFirst({
        where: {
          sessionId: session.id,
          formVersion: { templateId, template: { serviceId: session.serviceId ?? '' } },
          case: { status: { in: [...EDITABLE_CASE_STATUSES] } },
        },
        select: { id: true },
        orderBy: { openedAt: 'desc' },
      });
      const form = started
        ? await tx.formInstance.update({
            where: { id: started.id },
            // La voix ne reste pas active d'un opérateur à l'autre.
            data: { openedAt: new Date(), voiceEnabled: false },
            include: FORM,
          })
        : await this.create(tx, actor, session, templateId);
      if (session.state !== 'FORM_ACTIVE')
        await this.engine.step(unit, session, 'FORM_ACTIVE', { reason: 'form_opened' });
      return { form: describe(form) };
    });
  }

  /** Prise de contrôle par l'opérateur, ou restitution au citoyen. */
  async setHolder(actor: Actor, holder: FormHolder): Promise<void> {
    await this.change(actor, 'operator', async (tx, session, form) => {
      requireState(session, ...EDITABLE);
      if (form.holder === holder) return null;
      await this.trace(tx, actor, form, 'form.control_changed', { holder });
      return { data: { holder } };
    });
  }

  /** Passe à la vérification, si tous les champs obligatoires sont remplis. */
  review(actor: Actor): Promise<void> {
    return this.advance(actor, 'operator', async (unit, session, form) => {
      requireState(session, ...EDITABLE);
      assertComplete(form);
      const filled =
        session.state === 'FORM_ACTIVE'
          ? await this.engine.step(unit, session, 'DATA_COLLECTION', { reason: 'form_filled' })
          : session;
      await this.engine.step(unit, filled, 'REVIEW', { reason: 'form_review' });
    });
  }

  requestConfirmation(actor: Actor): Promise<void> {
    return this.advance(actor, 'operator', async (unit, session) => {
      requireState(session, 'REVIEW');
      await this.engine.step(unit, session, 'CITIZEN_CONFIRMATION', {
        reason: 'confirmation_requested',
      });
    });
  }

  /** Retour à la saisie, à la demande de l'opérateur ou du citoyen. */
  edit(actor: Actor, as: 'terminal' | 'operator'): Promise<void> {
    return this.advance(actor, as, async (unit, session, form) => {
      requireState(
        session,
        ...(as === 'operator' ? (['REVIEW'] as const) : []),
        'CITIZEN_CONFIRMATION',
      );
      await this.engine.step(unit, session, 'DATA_COLLECTION', { reason: 'corrections' });
      return form.confirmedAt ? { confirmedAt: null } : undefined;
    });
  }

  /** Accord du citoyen, sur la révision exacte qu'il a sous les yeux. */
  async confirm(actor: Actor, revision: number): Promise<void> {
    await this.change(actor, 'terminal', async (tx, session, form) => {
      requireState(session, 'CITIZEN_CONFIRMATION');
      if (form.confirmedAt) return null;
      if (form.revision !== revision)
        throw new ConflictException('Le formulaire a changé : relisez-le avant de confirmer');
      await this.trace(tx, actor, form, 'form.confirmed', { revision });
      return { data: { confirmedAt: new Date() } };
    });
  }

  // --- Saisie -------------------------------------------------------------

  write(actor: Actor, as: 'terminal' | 'operator', changes: Changes) {
    return this.fill(actor, as, (tx, session, form) =>
      this.applyChanges(tx, actor, as, session, form, changes),
    );
  }

  /** Confirme des valeurs extraites sans les changer. Corriger ou vider passe par la saisie. */
  validate(actor: Actor, as: 'terminal' | 'operator', reviewed: Reviewed) {
    return this.change(actor, as, async (tx, session, form) => {
      requireState(session, ...EDITABLE);
      const stored = new Map(form.values.map((item) => [item.fieldKey, item]));
      const conflicts: { field: string; value: unknown; revision: number }[] = [];
      const values: FormChanged['values'] = {};
      for (const { field, revision } of reviewed) {
        const known = stored.get(field);
        // Déjà confirmée ou remplacée par une saisie : rien à faire.
        if (known && known.validationStatus !== 'PENDING') continue;
        if (known?.revision !== revision) {
          conflicts.push({ field, value: known?.value ?? null, revision: known?.revision ?? 0 });
          continue;
        }
        values[field] = await this.setValue(tx, actor, form, field, {
          value: known.value,
          source: known.source,
          confidence: known.confidence?.toNumber() ?? null,
          base: revision,
        });
        stored.delete(field);
      }
      if (conflicts.length > 0) throw changed(conflicts);
      const count = Object.keys(values).length;
      if (count === 0) return null;
      await this.trace(tx, actor, form, 'form.values_validated', { count });
      return { data: { confirmedAt: null }, values };
    });
  }

  /** Modifie le contenu du formulaire : saisie, ou pièce déposée. */
  async fill(actor: Actor, as: 'terminal' | 'operator', work: Work) {
    let state: Session['state'] | undefined;
    const result = await this.change(actor, as, (tx, session, form) => {
      requireState(session, ...EDITABLE);
      state = session.state;
      return work(tx, session, form);
    });
    // Seule la première saisie change l'état de la session, donc passe par son moteur.
    if (state === 'FORM_ACTIVE') {
      await this.advance(actor, as, async (unit, session) => {
        if (session.state === 'FORM_ACTIVE')
          await this.engine.step(unit, session, 'DATA_COLLECTION', { reason: 'form_filled' });
      });
    }
    return result;
  }

  private async applyChanges(
    tx: Transaction,
    actor: Actor,
    as: 'terminal' | 'operator',
    _session: Session,
    form: Form,
    changes: Changes,
  ): Promise<Outcome | null> {
    const author: FormHolder = as === 'terminal' ? 'CITIZEN' : 'OPERATOR';
    if (form.holder !== author)
      throw new ConflictException(
        author === 'CITIZEN'
          ? 'L’opérateur a le contrôle du formulaire'
          : 'Le citoyen a le contrôle du formulaire',
      );

    const definition = definitionOf(form);
    const fields = new Map(formFields(definition).map((field) => [field.key, field]));
    const stored = new Map(form.values.map((item) => [item.fieldKey, item]));
    const errors: { path: string; code: string }[] = [];
    const accepted: { key: string; value: unknown; revision: number }[] = [];
    const conflicts: { field: string; value: unknown; revision: number }[] = [];

    for (const { field: key, value: input, baseRevision } of changes) {
      const reject = (code: string) => errors.push({ path: key, code });
      const field = fields.get(key);
      if (!field) {
        reject('unknown_field');
        continue;
      }
      // Déposé avec le dossier, et non saisi. La confirmation, elle, n'appartient qu'au citoyen.
      if (isFileField(field.type)) {
        reject('file');
        continue;
      }
      if (field.type === 'confirmation' && as !== 'terminal') {
        reject('citizen_only');
        continue;
      }
      const parsed =
        input === null ? ({ ok: true, value: null } as const) : parseFieldValue(field, input);
      if (!parsed.ok) {
        reject(parsed.code);
        continue;
      }
      const known = stored.get(key);
      const current = known?.value ?? null;
      // Même valeur : envoi répété après une coupure, sans effet.
      if (isDeepStrictEqual(current, parsed.value)) continue;
      const revision = known?.revision ?? 0;
      if (revision === baseRevision) accepted.push({ key, value: parsed.value, revision });
      else conflicts.push({ field: key, value: current, revision });
    }

    const next = { ...valuesOf(form) };
    for (const { key, value } of accepted) next[key] = value;
    const visible = new Set(visibleFields(definition, next).map((field) => field.key));
    for (const { key, value } of accepted)
      if (value !== null && !visible.has(key)) errors.push({ path: key, code: 'hidden' });

    // Tout ou rien : le client n'a pas à deviner ce qui a été gardé.
    if (errors.length > 0)
      throw new BadRequestException({ statusCode: 400, message: 'Données invalides', errors });
    if (conflicts.length > 0) throw changed(conflicts);
    if (accepted.length === 0) return null;

    const values: FormChanged['values'] = {};
    for (const { key, value, revision: base } of accepted) {
      values[key] = await this.setValue(tx, actor, form, key, {
        value,
        source: author,
        base,
        validationStatus:
          stored.get(key)?.validationStatus !== 'PENDING'
            ? 'CONFIRMED'
            : value === null
              ? 'REJECTED'
              : 'CORRECTED',
      });
    }
    return { data: { confirmedAt: null }, values };
  }

  /** Enregistre une valeur déjà contrôlée, avec son historique. */
  async setValue(
    tx: Transaction,
    actor: Actor,
    form: Form,
    key: string,
    {
      value,
      source,
      base,
      confidence = null,
      validationStatus = 'CONFIRMED',
    }: {
      value: unknown;
      source: FieldSource;
      base: number;
      confidence?: number | null;
      validationStatus?: ValidationStatus;
    },
  ) {
    const revision = base + 1;
    const entry = {
      value: value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue),
      source,
      confidence,
      validationStatus,
      revision,
    };
    await tx.fieldValue.upsert({
      where: { formInstanceId_fieldKey: { formInstanceId: form.id, fieldKey: key } },
      create: { ...identity(form, key), ...entry },
      update: { ...entry, acquiredAt: new Date() },
      select: { id: true },
    });
    await tx.fieldChange.createMany({
      data: [
        {
          ...identity(form, key),
          ...entry,
          actorId: actor.principal.kind === 'staff' ? actor.principal.userId : null,
        },
      ],
    });
    return describeValue({ value, source, confidence, validationStatus, revision });
  }

  // --- Technique ----------------------------------------------------------

  async session(tx: Transaction, actor: Actor, as: Party): Promise<Session> {
    const session =
      as === 'terminal'
        ? await this.engine.ofTerminal({ tx }, terminalId(actor))
        : as === 'operator'
          ? await this.engine.ofOperator({ tx }, staffId(actor))
          : await this.engine.ofGuest({ tx }, staffId(actor));
    if (!session || (as === 'guest' && !session.guestJoinedAt))
      throw new NotFoundException('Aucune session en cours');
    // Après une coupure, une autre personne peut être devant la borne : rien ne s'affiche avant
    // que l'opérateur ait confirmé la reprise.
    if (as === 'terminal' && !isAssisted(session.state))
      throw new ConflictException(`Action impossible dans l’état ${session.state}`);
    return session;
  }

  /** Dernier formulaire du service en cours : un transfert ailleurs n'emporte pas les données. */
  private current(tx: Transaction, session: Session): Promise<Form | null> {
    if (!session.serviceId) return Promise.resolve(null);
    return tx.formInstance.findFirst({
      where: {
        sessionId: session.id,
        formVersion: { template: { serviceId: session.serviceId } },
      },
      include: FORM,
      orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
    });
  }

  async required(tx: Transaction, session: Session): Promise<Form> {
    const form = await this.current(tx, session);
    if (!form) throw new NotFoundException('Aucun formulaire ouvert');
    return form;
  }

  /** Formulaire verrouillé, avec la session relue ensuite : son état ne peut plus surprendre. */
  async locked(tx: Transaction, actor: Actor, as: Party) {
    const { id } = await this.required(tx, await this.session(tx, actor, as));
    await tx.$queryRaw`SELECT 1 FROM "FormInstance" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const session = await this.session(tx, actor, as);
    const form = await this.required(tx, session);
    if (form.id !== id) throw new ConflictException('Un autre formulaire vient d’être ouvert');
    if (!isEditableCase(form.case.status))
      throw new ConflictException('Le dossier est déjà déposé');
    return { session, form };
  }

  /** Modifie le formulaire sans toucher à l'état de la session. */
  async change(actor: Actor, as: Party, work: Work) {
    const { view, publish } = await this.db.asSystem(async (tx) => {
      const { session, form } = await this.locked(tx, actor, as);
      const outcome = await work(tx, session, form);
      return outcome
        ? this.save(tx, session, form, outcome)
        : { view: describe(form), publish: null };
    });
    publish?.();
    return { form: view };
  }

  /** Fait avancer la session, en tenant aussi le formulaire. */
  async advance(
    actor: Actor,
    as: 'terminal' | 'operator',
    work: (
      unit: Unit,
      session: Session,
      form: Form,
    ) => Promise<Prisma.FormInstanceUncheckedUpdateInput | undefined | void>,
  ): Promise<void> {
    const publish = await this.engine.run(actor, async (unit) => {
      const { session, form } = await this.locked(unit.tx, actor, as);
      const data = await work(unit, session, form);
      return data ? (await this.save(unit.tx, session, form, { data })).publish : null;
    });
    publish?.();
  }

  private async save(
    tx: Transaction,
    session: Session,
    form: Form,
    { data, values = {} }: Outcome,
  ) {
    const saved = await tx.formInstance.update({
      where: { id: form.id },
      data: { ...data, revision: { increment: 1 } },
      include: FORM,
    });
    const rooms = [
      terminalRoom(session.terminalId),
      ...(session.operatorId ? [userRoom(session.operatorId)] : []),
      ...(session.guestId && session.guestJoinedAt ? [userRoom(session.guestId)] : []),
    ];
    const message: FormChanged = {
      formId: saved.id,
      revision: saved.revision,
      holder: saved.holder,
      confirmed: saved.confirmedAt !== null,
      voiceEnabled: saved.voiceEnabled,
      values,
    };
    return {
      view: describe(saved),
      publish: () => this.realtime.emit(rooms, WS_EVENTS.FORM_CHANGED, message),
    };
  }

  private async create(
    tx: Transaction,
    actor: Actor,
    session: Session,
    templateId: string,
  ): Promise<Form> {
    const version = await tx.formVersion.findFirst({
      where: { templateId, status: 'PUBLISHED', template: { serviceId: session.serviceId ?? '' } },
    });
    if (!session.serviceId || !version)
      throw new NotFoundException('Formulaire introuvable pour ce service');
    const { administrationId } = version;
    // Le dossier existe dès l'ouverture : les pièces et la sauvegarde s'y rattachent.
    const { id: caseId, reference } = await tx.case.create({
      data: {
        administrationId,
        serviceId: session.serviceId,
        sessionId: session.id,
        reference: newReference(),
      },
      select: { id: true, reference: true },
    });
    const defaults = formFields(version.definition as unknown as FormDefinition).flatMap((field) =>
      field.defaultValue === undefined
        ? []
        : [
            {
              fieldKey: field.key,
              value: field.defaultValue as Prisma.InputJsonValue,
              source: 'DEFAULT' as const,
              validationStatus: 'CONFIRMED' as const,
            },
          ],
    );
    const form = await tx.formInstance.create({
      data: {
        administrationId,
        caseId,
        formVersionId: version.id,
        sessionId: session.id,
        openedAt: new Date(),
      },
    });
    await tx.fieldValue.createMany({
      data: defaults.map((item) => ({ ...item, administrationId, formInstanceId: form.id })),
    });
    const created = await tx.formInstance.findUniqueOrThrow({
      where: { id: form.id },
      include: FORM,
    });
    await this.trace(tx, actor, created, 'form.opened', { version: version.version, reference });
    return created;
  }

  /** L'audit dit ce qui s'est passé, jamais ce qui a été saisi. */
  private trace(
    tx: Transaction,
    actor: Actor,
    form: Form,
    action: string,
    metadata: Record<string, string | number>,
  ) {
    return this.audit.record(tx, actor, {
      action,
      resourceType: 'FormInstance',
      resourceId: form.id,
      administrationId: form.administrationId,
      metadata,
    });
  }
}

export interface Outcome {
  data: Prisma.FormInstanceUncheckedUpdateInput;
  values?: FormChanged['values'];
}
type Work = (tx: Transaction, session: Session, form: Form) => Promise<Outcome | null>;

/** Refuse un dossier incomplet, ou dont une valeur extraite n'a été relue par personne. */
export function assertComplete(form: Form): void {
  const missing = missingFields(definitionOf(form), valuesOf(form));
  const documents = missingDocuments(form.formVersion.template.service, form.case.attachments);
  const unconfirmed = unconfirmedFields(form);
  if (missing.length + documents.length + unconfirmed.length > 0)
    throw new ConflictException({
      statusCode: 409,
      message: 'Le dossier est incomplet',
      missing,
      unconfirmed,
      missingDocuments: documents,
    });
}

export const definitionOf = (form: Form) =>
  form.formVersion.definition as unknown as FormDefinition;

export const valuesOf = (form: Form): Record<string, unknown> =>
  Object.fromEntries(form.values.map((item) => [item.fieldKey, item.value]));

/** Valeurs lues ou entendues, affichées, et que personne n'a encore confirmées. */
function unconfirmedFields(form: Form): string[] {
  const visible = visibleFields(definitionOf(form), valuesOf(form)).map((field) => field.key);
  const pending = new Set(
    form.values.filter((item) => item.validationStatus === 'PENDING').map((item) => item.fieldKey),
  );
  return visible.filter((key) => pending.has(key));
}

/** À revoir quand de vrais moteurs auront été évalués sur des documents sénégalais. */
const UNCERTAIN_BELOW = 0.8;

const describeValue = <T extends { confidence: number | null; validationStatus: ValidationStatus }>(
  value: T,
) => ({
  ...value,
  uncertain: value.validationStatus === 'PENDING' && (value.confidence ?? 0) < UNCERTAIN_BELOW,
});

const changed = (conflicts: { field: string; value: unknown; revision: number }[]) =>
  new ConflictException({
    statusCode: 409,
    message: 'Ces champs ont changé entre-temps',
    conflicts,
  });

const identity = (form: Form, fieldKey: string) => ({
  administrationId: form.administrationId,
  formInstanceId: form.id,
  fieldKey,
});

function describe(form: Form) {
  const { template, version } = form.formVersion;
  const definition = definitionOf(form);
  return {
    id: form.id,
    revision: form.revision,
    holder: form.holder,
    confirmedAt: form.confirmedAt,
    voiceEnabled: form.voiceEnabled,
    template: { id: template.id, code: template.code, name: template.name },
    version,
    definition,
    values: Object.fromEntries(
      form.values.map(({ fieldKey, value, source, confidence, validationStatus, revision }) => [
        fieldKey,
        describeValue({
          value,
          source,
          confidence: confidence?.toNumber() ?? null,
          validationStatus,
          revision,
        }),
      ]),
    ),
    missing: missingFields(definition, valuesOf(form)),
    unconfirmed: unconfirmedFields(form),
    case: {
      reference: form.case.reference,
      status: form.case.status,
      savedAt: form.case.savedAt,
      submittedAt: form.case.submittedAt,
      requiredDocuments: requiredDocuments(template.service),
      missingDocuments: missingDocuments(template.service, form.case.attachments),
      attachments: form.case.attachments.map(describeAttachment),
    },
  };
}

export const describeAttachment = ({
  id,
  kind,
  code,
  contentType,
  sizeBytes,
  createdAt,
}: Form['case']['attachments'][number]) => ({ id, kind, code, contentType, sizeBytes, createdAt });
