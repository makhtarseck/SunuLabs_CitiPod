import { CASE_STATUSES, TRANSMISSION_STATUSES } from './cases.js';
import { COMMAND_STATUSES } from './devices.js';
import { READING_OUTCOMES } from './extraction.js';
import { FORM_HOLDERS, formDefinitionSchema } from './forms.js';
import { SESSION_STATES } from './session.js';
import { z } from './zod.js';

/**
 * Réponses de l'API lues par les écrans. Un champ ajouté par l'API est ignoré ; un champ retiré ou
 * changé est refusé, au lieu de casser l'affichage plus loin.
 */
const date = z.iso.datetime();
const localized = z.object({
  fr: z.string(),
  wo: z.string().optional(),
  en: z.string().optional(),
});
const person = z.object({ id: z.uuid(), displayName: z.string() });

export const LANGUAGE_CODES = ['fr', 'wo', 'en'] as const;
export type LanguageCode = (typeof LANGUAGE_CODES)[number];

/** Texte dans la langue demandée, ou en français s'il n'est pas traduit. */
export function localize(text: z.infer<typeof localized>, language: string): string {
  return text[language as LanguageCode] ?? text.fr;
}

const sessionFields = z.object({
  id: z.uuid(),
  state: z.enum(SESSION_STATES),
  resumeState: z.enum(SESSION_STATES).nullable(),
  revision: z.number(),
  language: z.enum(LANGUAGE_CODES),
  stateChangedAt: date,
  queuedAt: date.nullable(),
  connectedAt: date.nullable(),
  /** Null : assistance générale, ou service pas encore choisi. */
  service: z
    .object({ id: z.uuid(), name: localized, administration: z.object({ name: z.string() }) })
    .nullable(),
  operator: person.nullable(),
  guest: person.nullable(),
  /** Null : l'invitation n'a pas encore de réponse. */
  guestJoinedAt: date.nullable(),
  terminal: z.object({
    code: z.string(),
    center: z.object({ name: z.string(), city: z.string().nullable() }),
  }),
});

export const sessionViewSchema = sessionFields.extend({
  waiting: z
    .object({
      position: z.number().int().positive(),
      /** Null : aucun opérateur en service. */
      estimatedSeconds: z.number().nullable(),
    })
    .nullable(),
});
export type SessionView = z.infer<typeof sessionViewSchema>;

export const currentSessionSchema = z.object({
  session: sessionViewSchema.nullable(),
  /** La borne n'ouvre plus de session. Celle en cours va à son terme. */
  inMaintenance: z.boolean(),
});

export const operatorStatusSchema = z.object({
  available: z.boolean(),
  session: sessionViewSchema.nullable(),
  /** Session d'un collègue qui demande de l'aide. */
  invitation: sessionViewSchema.nullable(),
});
export type OperatorStatus = z.infer<typeof operatorStatusSchema>;

export const sessionListSchema = z.object({ items: z.array(sessionFields) });
export type ListedSession = z.infer<typeof sessionFields>;

export const queuesSchema = z.array(
  z.object({
    id: z.uuid(),
    administrationId: z.uuid(),
    serviceId: z.uuid(),
    isOpen: z.boolean(),
    serviceName: localized,
    routingMode: z.enum(['DEDICATED', 'SHARED']),
    waiting: z.number(),
    oldestQueuedAt: date.nullable(),
    operatorsOnDuty: z.number(),
    operatorsFree: z.number(),
  }),
);
export type QueueView = z.infer<typeof queuesSchema>[number];

export const colleaguesSchema = z.array(
  person.extend({ languages: z.array(z.string()), canTakeOver: z.boolean() }),
);
export type Colleague = z.infer<typeof colleaguesSchema>[number];

/** Service du catalogue, déjà traduit par l'API. */
export const catalogSchema = z.array(
  z.object({
    id: z.uuid(),
    category: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    feeAmount: z.number(),
    requiredDocuments: z.array(
      z.object({ code: z.string(), label: z.string(), mandatory: z.boolean() }),
    ),
  }),
);
export type CatalogService = z.infer<typeof catalogSchema>[number];

export const videoAccessSchema = z.object({ url: z.string(), token: z.string() });
export type VideoAccess = z.infer<typeof videoAccessSchema>;

/**
 * La visio est-elle ouverte ? Oui dès l'acceptation, et encore pendant une coupure : l'opérateur
 * doit voir si c'est toujours la même personne avant de reprendre.
 */
export function isCallOpen({ state, operator }: Pick<SessionView, 'state' | 'operator'>): boolean {
  return operator !== null && state !== 'CONNECTING' && state !== 'SESSION_CLOSING';
}

const attachment = z.object({
  id: z.uuid(),
  kind: z.enum(['FIELD', 'SUPPORTING', 'DELIVERED']),
  code: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  createdAt: date,
});
export type AttachmentView = z.infer<typeof attachment>;

const formValue = z.object({
  value: z.unknown(),
  revision: z.number(),
  source: z.string(),
  /** `PENDING` : lue ou entendue, et encore confirmée par personne. */
  validationStatus: z.string(),
  /** Le moteur n'est pas sûr de lui : à regarder de près. */
  uncertain: z.boolean(),
});
export type FormValue = z.infer<typeof formValue>;

const formView = z.object({
  id: z.uuid(),
  revision: z.number(),
  holder: z.enum(FORM_HOLDERS),
  /** Accord du citoyen sur le contenu actuel. Toute modification l'annule. */
  confirmedAt: date.nullable(),
  /** L'opérateur a autorisé la saisie vocale. */
  voiceEnabled: z.boolean(),
  template: z.object({ id: z.uuid(), name: localized }),
  definition: formDefinitionSchema,
  values: z.record(z.string(), formValue),
  case: z.object({
    reference: z.string(),
    status: z.enum(CASE_STATUSES),
    savedAt: date.nullable(),
    submittedAt: date.nullable(),
    requiredDocuments: z.array(
      z.object({ code: z.string(), label: localized, mandatory: z.boolean() }),
    ),
    attachments: z.array(attachment),
  }),
});
export type FormView = z.infer<typeof formView>;
export const currentFormSchema = z.object({ form: formView.nullable() });

/** Ce qu'une lecture de pièce a donné, champ par champ. */
export const extractionSchema = z.object({
  form: formView,
  /** Moteur de démonstration : les valeurs sont inventées. */
  simulated: z.boolean(),
  results: z.array(
    z.object({
      name: z.string(),
      field: z.string().nullable(),
      outcome: z.enum(READING_OUTCOMES),
      proposed: z.unknown().optional(),
    }),
  ),
});
export type Extraction = z.infer<typeof extractionSchema>;
export const heardSchema = extractionSchema.extend({ text: z.string() });

export const formChoicesSchema = z.array(z.object({ id: z.uuid(), name: localized }));

export const peripheralsSchema = z.object({
  agentConnected: z.boolean(),
  peripherals: z.array(
    z.object({
      id: z.uuid(),
      type: z.string(),
      label: z.string(),
      status: z.enum(['READY', 'UNAVAILABLE', 'ERROR']),
      operation: z.string().nullable(),
    }),
  ),
});

export const commandsSchema = z.array(
  z.object({
    id: z.uuid(),
    operation: z.string(),
    status: z.enum(COMMAND_STATUSES),
    errorCode: z.string().nullable(),
    parameters: z.object({
      target: z.object({ kind: z.string(), code: z.string() }).optional(),
      document: z.enum(['receipt', 'delivered']).optional(),
      attachmentId: z.uuid().optional(),
    }),
  }),
);
export type CommandView = z.infer<typeof commandsSchema>[number];

/** Où en est un dossier, sans aucune donnée du citoyen. */
export const caseLookupSchema = z.object({
  reference: z.string(),
  status: z.enum(CASE_STATUSES),
  statusNote: z.string().nullable(),
  submittedAt: date.nullable(),
  service: z.object({ id: z.uuid(), name: localized }),
});
export type CaseLookup = z.infer<typeof caseLookupSchema>;

/** Documents remis pendant la session. */
export const deliveredSchema = z.array(attachment);

const caseSummary = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(CASE_STATUSES),
  /** Motif d'un refus, transmis au citoyen. */
  statusNote: z.string().nullable(),
  externalReference: z.string().nullable(),
  submittedAt: date,
  service: z.object({ id: z.uuid(), name: localized }),
  /** Null : aucun système connecté, le dossier se traite à la main. */
  transmission: z
    .object({
      status: z.enum(TRANSMISSION_STATUSES),
      attempts: z.number(),
      errorCode: z.string().nullable(),
    })
    .nullable(),
});
export type CaseSummary = z.infer<typeof caseSummary>;

export const caseListSchema = z.object({
  items: z.array(caseSummary),
  nextCursor: z.uuid().nullable(),
});

export const caseDetailSchema = caseSummary.extend({
  form: z.object({
    name: localized,
    definition: formDefinitionSchema,
    values: z.record(z.string(), z.object({ value: z.unknown() })),
  }),
  requiredDocuments: z.array(z.object({ code: z.string(), label: localized })),
  attachments: z.array(attachment),
  history: z.array(
    z.object({
      action: z.string(),
      metadata: z.record(z.string(), z.unknown()).nullable(),
      at: date,
      /** Null : le système, ou un opérateur d'une autre administration. */
      by: z.string().nullable(),
    }),
  ),
});
export type CaseDetail = z.infer<typeof caseDetailSchema>;
