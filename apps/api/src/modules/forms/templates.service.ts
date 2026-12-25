import { type FormDefinition, formDefinitionSchema, localizedText } from '@citipod/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '#prisma/client.js';
import { type Actor, managementScope } from '../../auth/principal.js';
import { lowerCode } from '../../common/fields.js';
import { pageArgs, pageSchema, toPage } from '../../common/pagination.js';
import { ScopedDatabase, type Transaction } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';

export const createTemplateSchema = z.strictObject({
  serviceId: z.uuid(),
  code: lowerCode,
  name: localizedText(),
});
export type CreateTemplate = z.infer<typeof createTemplateSchema>;
export const draftSchema = z.strictObject({ definition: formDefinitionSchema });
export const listTemplatesSchema = pageSchema.extend({ serviceId: z.uuid().optional() });
export type ListTemplates = z.infer<typeof listTemplatesSchema>;

const TEMPLATE = {
  id: true,
  administrationId: true,
  serviceId: true,
  code: true,
  name: true,
} as const;
const VERSION = { version: true, status: true, publishedAt: true, updatedAt: true } as const;

/** Modèles de formulaires, créés et versionnés sans modifier le code (§4.6). */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
  ) {}

  async list({ principal }: Actor, query: ListTemplates) {
    const rows = await this.db.run(managementScope(principal), (tx) =>
      tx.formTemplate.findMany({
        ...pageArgs(query),
        select: {
          ...TEMPLATE,
          // Au plus deux : le brouillon et la version en service.
          versions: {
            where: { status: { in: ['DRAFT', 'PUBLISHED'] } },
            select: VERSION,
            orderBy: { version: 'desc' },
          },
        },
        where: { ...(query.serviceId && { serviceId: query.serviceId }) },
      }),
    );
    return toPage(rows, query);
  }

  get({ principal }: Actor, id: string) {
    return this.db.run(managementScope(principal), async (tx) => {
      const template = await tx.formTemplate.findUnique({
        where: { id },
        select: { ...TEMPLATE, versions: { select: VERSION, orderBy: { version: 'desc' } } },
      });
      if (!template) throw notFound();
      return template;
    });
  }

  async version({ principal }: Actor, templateId: string, version: number) {
    const found = await this.db.run(managementScope(principal), (tx) =>
      tx.formVersion.findUnique({
        where: { templateId_version: { templateId, version } },
        select: { ...VERSION, definition: true },
      }),
    );
    if (!found) throw notFound();
    return found;
  }

  create(actor: Actor, input: CreateTemplate) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const service = await tx.service.findUnique({
        where: { id: input.serviceId },
        select: { administrationId: true },
      });
      if (!service) throw new NotFoundException('Service introuvable');
      const template = await tx.formTemplate.create({
        data: { ...input, administrationId: service.administrationId },
        select: TEMPLATE,
      });
      await this.trace(tx, actor, 'form_template.created', template);
      return template;
    });
  }

  /** Remplace le brouillon, ou en ouvre un nouveau après une publication. */
  saveDraft(actor: Actor, id: string, definition: FormDefinition) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const template = await this.lock(tx, id);
      const json = definition as unknown as Prisma.InputJsonValue;
      const draft = await tx.formVersion.findFirst({
        where: { templateId: id, status: 'DRAFT' },
        select: { id: true },
      });
      const last = await tx.formVersion.aggregate({
        where: { templateId: id },
        _max: { version: true },
      });
      const saved = draft
        ? await tx.formVersion.update({
            where: { id: draft.id },
            data: { definition: json },
            select: VERSION,
          })
        : await tx.formVersion.create({
            data: {
              templateId: id,
              administrationId: template.administrationId,
              version: (last._max.version ?? 0) + 1,
              definition: json,
            },
            select: VERSION,
          });
      await this.trace(tx, actor, 'form_template.draft_saved', template, saved.version);
      return saved;
    });
  }

  /** Les formulaires déjà ouverts gardent leur version ; les suivants utilisent la nouvelle. */
  publish(actor: Actor, id: string) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const template = await this.lock(tx, id);
      const draft = await tx.formVersion.findFirst({
        where: { templateId: id, status: 'DRAFT' },
        select: { id: true },
      });
      if (!draft) throw new NotFoundException('Aucun brouillon à publier');
      await tx.formVersion.updateMany({
        where: { templateId: id, status: 'PUBLISHED' },
        data: { status: 'ARCHIVED' },
      });
      const published = await tx.formVersion.update({
        where: { id: draft.id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
        select: VERSION,
      });
      await this.trace(tx, actor, 'form_template.published', template, published.version);
      return published;
    });
  }

  /** Deux administrateurs qui enregistrent en même temps passent l'un après l'autre. */
  private async lock(tx: Transaction, id: string) {
    await tx.$queryRaw`SELECT 1 FROM "FormTemplate" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const template = await tx.formTemplate.findUnique({ where: { id }, select: TEMPLATE });
    if (!template) throw notFound();
    return template;
  }

  private trace(
    tx: Transaction,
    actor: Actor,
    action: string,
    template: { id: string; administrationId: string },
    version?: number,
  ) {
    return this.audit.record(tx, actor, {
      action,
      resourceType: 'FormTemplate',
      resourceId: template.id,
      administrationId: template.administrationId,
      metadata: version === undefined ? {} : { version },
    });
  }
}

const notFound = () => new NotFoundException('Formulaire introuvable');
