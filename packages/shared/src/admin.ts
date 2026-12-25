import { formDefinitionSchema } from './forms.js';
import { localizedText } from './localized.js';
import { ROLES } from './roles.js';
import { LANGUAGE_CODES } from './views.js';
import { z } from './zod.js';

/** Code d'une organisation, d'un centre ou d'une borne : MAIRIE-BARGNY. */
export const upperCode = z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,40}$/);

/** Code d'un service ou d'un justificatif : extrait-naissance. */
export const lowerCode = z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/);

/** Connecteurs disponibles. Un nouveau s'ajoute ici et dans `connectors.module.ts`. */
export const CONNECTORS = ['simulation'] as const;

export const ROUTING_MODES = ['DEDICATED', 'SHARED'] as const;
export const TERMINAL_STATUSES = ['ONLINE', 'OFFLINE', 'MAINTENANCE'] as const;
export const PERIPHERAL_TYPES = [
  'SCANNER',
  'PRINTER',
  'CAMERA',
  'CARD_READER',
  'FINGERPRINT_READER',
] as const;

/** Réponses de l'API lues par le back-office (voir aussi `views.ts`). */
const date = z.iso.datetime();
const localized = localizedText(1_000);

/** Contrat d'une réponse, pour qui l'utilise sans dépendre de Zod. */
export type Schema<T> = z.ZodType<T>;

export const pageOf = <T>(item: Schema<T>) =>
  z.object({ items: z.array(item), nextCursor: z.uuid().nullable() });

/** Compte connecté, tel que l'API le voit. */
export const meSchema = z.object({ userId: z.uuid(), administrationId: z.uuid().nullable() });

export const administrationSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  connector: z.string().nullable(),
});
export type Administration = z.infer<typeof administrationSchema>;

export const serviceSchema = z.object({
  id: z.uuid(),
  administrationId: z.uuid(),
  code: z.string(),
  category: z.string(),
  name: localized,
  description: localized.nullable(),
  routingMode: z.enum(ROUTING_MODES),
  requiredDocuments: z.array(
    z.object({ code: z.string(), label: localized, mandatory: z.boolean() }),
  ),
  feeAmount: z.number(),
  validationRequired: z.boolean(),
  isActive: z.boolean(),
});
export type Service = z.infer<typeof serviceSchema>;

export const centerSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  city: z.string().nullable(),
});
export type Center = z.infer<typeof centerSchema>;

export const terminalSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  centerId: z.uuid(),
  isActive: z.boolean(),
  status: z.enum(TERMINAL_STATUSES),
  lastSeenAt: date.nullable(),
  agentSeenAt: date.nullable(),
  agentVersion: z.string().nullable(),
  peripherals: z.array(
    z.object({
      id: z.uuid(),
      type: z.enum(PERIPHERAL_TYPES),
      label: z.string(),
      status: z.enum(['READY', 'UNAVAILABLE', 'ERROR']),
    }),
  ),
});
export type Terminal = z.infer<typeof terminalSchema>;

/** Identifiants d'une borne : le secret n'est lisible que dans cette réponse. */
export const terminalCredentialsSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string(),
});
export const createdTerminalSchema = terminalSchema.extend({
  credentials: terminalCredentialsSchema,
});

export const staffSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  administrationId: z.uuid().nullable(),
  languages: z.array(z.enum(LANGUAGE_CODES)),
  isActive: z.boolean(),
});
export type Staff = z.infer<typeof staffSchema>;

export const staffDetailSchema = staffSchema.extend({
  username: z.string(),
  email: z.string().nullable(),
  roles: z.array(z.enum(ROLES)),
});
export type StaffDetail = z.infer<typeof staffDetailSchema>;

/** Le mot de passe provisoire n'est lisible que dans cette réponse. */
export const temporaryPasswordSchema = z.object({ temporaryPassword: z.string() });
export const createdStaffSchema = temporaryPasswordSchema.extend({
  id: z.uuid(),
  username: z.string(),
});

export const authorizationsSchema = z.array(
  z.object({
    id: z.uuid(),
    userId: z.uuid(),
    serviceId: z.uuid(),
    expiresAt: date.nullable(),
  }),
);

const formVersion = z.object({
  version: z.number(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
  publishedAt: date.nullable(),
  updatedAt: date,
});
export type FormVersion = z.infer<typeof formVersion>;
/** Réponse à un enregistrement ou à une publication. */
export const savedVersionSchema = formVersion;

/** Dans la liste, seuls le brouillon et la version en service sont donnés. */
export const formTemplateSchema = z.object({
  id: z.uuid(),
  serviceId: z.uuid(),
  code: z.string(),
  name: localized,
  versions: z.array(formVersion),
});
export type FormTemplate = z.infer<typeof formTemplateSchema>;

export const formVersionSchema = formVersion.extend({ definition: formDefinitionSchema });

/** Réponse à une création : seul l'identifiant sert, pour ouvrir l'élément. */
export const createdSchema = z.object({ id: z.uuid() });
