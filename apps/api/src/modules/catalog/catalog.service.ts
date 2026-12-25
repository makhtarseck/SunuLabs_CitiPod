import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '#prisma/client.js';
import { type Actor, managementScope, scopeOf } from '../../auth/principal.js';
import { label, localizedText, lowerCode, notEmpty, upperCode } from '../../common/fields.js';
import { pageArgs, pageSchema, toPage } from '../../common/pagination.js';
import { ENV, type Env } from '../../config/env.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CONNECTORS } from '../connectors/connector.js';

export const createAdministrationSchema = z.strictObject({ code: upperCode, name: label });
export type CreateAdministration = z.infer<typeof createAdministrationSchema>;
export const updateAdministrationSchema = z
  .strictObject({
    name: label.optional(),
    isActive: z.boolean().optional(),
    /** Null : les dossiers se traitent dans le back-office. */
    connector: z.enum(CONNECTORS).nullable().optional(),
  })
  .refine(notEmpty, 'aucune modification');
export type UpdateAdministration = z.infer<typeof updateAdministrationSchema>;

const serviceFields = z.strictObject({
  category: lowerCode,
  name: localizedText(),
  description: localizedText(1_000).nullable(),
  routingMode: z.enum(['DEDICATED', 'SHARED']),
  requiredDocuments: z
    .array(z.strictObject({ code: lowerCode, label: localizedText(), mandatory: z.boolean() }))
    .max(30)
    .refine((list) => new Set(list.map(({ code }) => code)).size === list.length, 'code en double'),
  /** En francs CFA. */
  feeAmount: z.number().int().min(0).max(10_000_000),
  /** Un responsable valide chaque dossier avant sa transmission. */
  validationRequired: z.boolean(),
  isActive: z.boolean(),
});
export const createServiceSchema = serviceFields.extend({
  administrationId: z.uuid(),
  code: lowerCode,
  description: serviceFields.shape.description.default(null),
  routingMode: serviceFields.shape.routingMode.default('DEDICATED'),
  requiredDocuments: serviceFields.shape.requiredDocuments.default([]),
  feeAmount: serviceFields.shape.feeAmount.default(0),
  validationRequired: serviceFields.shape.validationRequired.default(false),
  // Un service se prépare avant d'être visible sur les bornes.
  isActive: serviceFields.shape.isActive.default(false),
});
export type CreateService = z.infer<typeof createServiceSchema>;
/** Le code et l'administration d'un service ne changent jamais : des dossiers y font référence. */
export const updateServiceSchema = serviceFields.partial().refine(notEmpty, 'aucune modification');
export type UpdateService = z.infer<typeof updateServiceSchema>;

export const listServicesSchema = pageSchema.extend({
  administrationId: z.uuid().optional(),
  category: lowerCode.optional(),
});
export type ListServices = z.infer<typeof listServicesSchema>;

export const searchCatalogSchema = z.object({
  language: z.enum(['fr', 'wo', 'en']).default('fr'),
  category: lowerCode.optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
export type SearchCatalog = z.infer<typeof searchCatalogSchema>;

const ADMINISTRATION = {
  id: true,
  code: true,
  name: true,
  isActive: true,
  connector: true,
} as const;
const SERVICE = {
  id: true,
  administrationId: true,
  code: true,
  category: true,
  name: true,
  description: true,
  routingMode: true,
  requiredDocuments: true,
  feeAmount: true,
  validationRequired: true,
  isActive: true,
} as const;

type Localized = z.infer<ReturnType<typeof localizedText>>;
export type RequiredDocument = z.infer<typeof serviceFields>['requiredDocuments'][number];

/** Ignore la casse et les accents : « etat civil » trouve « État civil ». */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Administrations et services configurables sans modifier le code (§4.3). */
@Injectable()
export class CatalogService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async listAdministrations({ principal }: Actor, query: z.infer<typeof pageSchema>) {
    const rows = await this.db.run(scopeOf(principal), (tx) =>
      tx.administration.findMany({ ...pageArgs(query), select: ADMINISTRATION }),
    );
    return toPage(rows, query);
  }

  createAdministration(actor: Actor, data: CreateAdministration) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const created = await tx.administration.create({ data, select: ADMINISTRATION });
      await this.audit.record(tx, actor, {
        action: 'administration.created',
        resourceType: 'Administration',
        resourceId: created.id,
        administrationId: created.id,
      });
      return created;
    });
  }

  updateAdministration(actor: Actor, id: string, input: UpdateAdministration) {
    if (input.connector === 'simulation' && !this.env.SIMULATED_CONNECTOR)
      throw new BadRequestException('Le connecteur de démonstration n’est pas autorisé ici');
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const data = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...(input.connector !== undefined && { connector: input.connector }),
      };
      const updated = await tx.administration.update({
        where: { id },
        data,
        select: ADMINISTRATION,
      });
      await this.audit.record(tx, actor, {
        action: 'administration.updated',
        resourceType: 'Administration',
        resourceId: id,
        administrationId: id,
        metadata: { fields: Object.keys(input).join(',') },
      });
      return updated;
    });
  }

  async listServices({ principal }: Actor, query: ListServices) {
    const { administrationId, category } = query;
    const rows = await this.db.run(managementScope(principal), (tx) =>
      tx.service.findMany({
        ...pageArgs(query),
        select: SERVICE,
        where: { ...(administrationId && { administrationId }), ...(category && { category }) },
      }),
    );
    return toPage(rows, query);
  }

  async getService({ principal }: Actor, id: string) {
    const service = await this.db.run(managementScope(principal), (tx) =>
      tx.service.findUnique({ where: { id }, select: SERVICE }),
    );
    if (!service) throw new NotFoundException('Service introuvable');
    return service;
  }

  /** Crée le service et sa file d'attente. */
  createService(actor: Actor, { description, ...input }: CreateService) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const { administrationId } = input;
      const administration = await tx.administration.findUnique({
        where: { id: administrationId },
        select: { id: true },
      });
      if (!administration) throw new NotFoundException('Administration introuvable');
      const service = await tx.service.create({
        data: { ...input, ...(description && { description }) },
        select: SERVICE,
      });
      await tx.queue.create({
        data: { administrationId, serviceId: service.id, name: 'principale' },
      });
      await this.audit.record(tx, actor, {
        action: 'service.created',
        resourceType: 'Service',
        resourceId: service.id,
        administrationId,
      });
      return service;
    });
  }

  updateService(actor: Actor, id: string, input: UpdateService) {
    return this.db.run(managementScope(actor.principal), async (tx) => {
      const { description, ...fields } = input;
      const defined = Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      );
      const service = await tx.service.update({
        where: { id },
        data: {
          ...defined,
          ...(description !== undefined && { description: description ?? Prisma.DbNull }),
        },
        select: SERVICE,
      });
      await this.audit.record(tx, actor, {
        action: 'service.updated',
        resourceType: 'Service',
        resourceId: id,
        administrationId: service.administrationId,
        metadata: { fields: Object.keys(input).join(',') },
      });
      return service;
    });
  }

  /** Catalogue présenté sur la borne, dans la langue du citoyen, avec repli en français. */
  async search({ principal }: Actor, { language, category, q }: SearchCatalog) {
    const services = await this.db.run(scopeOf(principal), (tx) =>
      tx.service.findMany({
        where: {
          isActive: true,
          administration: { isActive: true },
          ...(category && { category }),
        },
        select: { ...SERVICE, administration: { select: { id: true, name: true } } },
        orderBy: [{ category: 'asc' }, { code: 'asc' }],
        take: 500,
      }),
    );
    const translate = (text: unknown) => {
      const localized = text as Localized | null;
      return localized ? (localized[language] ?? localized.fr) : null;
    };
    const words = q ? normalize(q).split(/\s+/) : [];
    return services
      .filter(({ name, description, category: family }) => {
        // La recherche couvre toutes les langues : la borne peut être en wolof et la requête en français.
        const text = normalize(
          [name, description].flatMap((item) => Object.values(item ?? {})).join(' ') + ` ${family}`,
        );
        return words.every((word) => text.includes(word));
      })
      .map((service) => ({
        id: service.id,
        code: service.code,
        category: service.category,
        administration: service.administration,
        name: translate(service.name),
        description: translate(service.description),
        feeAmount: service.feeAmount,
        requiredDocuments: (service.requiredDocuments as unknown as RequiredDocument[]).map(
          (document) => ({
            code: document.code,
            label: translate(document.label),
            mandatory: document.mandatory,
          }),
        ),
      }));
  }
}
