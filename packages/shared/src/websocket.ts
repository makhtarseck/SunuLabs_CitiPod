import { COMMAND_STATUSES } from './devices.js';
import { FORM_HOLDERS } from './forms.js';
import { SESSION_STATES } from './session.js';
import { z } from './zod.js';

/** Noms des événements Socket.IO échangés entre le backend et ses clients. */
export const WS_EVENTS = {
  PING: 'ping',
  PONG: 'pong',
  /** Vers la borne et l'opérateur concernés : relire la session. */
  SESSION_CHANGED: 'session.changed',
  /** Vers le personnel du service : relire les files. */
  QUEUE_CHANGED: 'queue.changed',
  /** Vers les participants d'une session : saisie, contrôle ou étape du formulaire. */
  FORM_CHANGED: 'form.changed',
  /** Vers la borne et l'opérateur : une commande de périphérique a avancé. */
  COMMAND_CHANGED: 'command.changed',
  /** Vers le Device Agent seul : retirer ses commandes auprès de l'API. */
  COMMAND_AVAILABLE: 'command.available',
  /** Vers la borne : sa mise en service a changé. */
  TERMINAL_CHANGED: 'terminal.changed',
} as const;

export const pingSchema = z.strictObject({ sentAt: z.number().int().nonnegative() });
export type PingPayload = z.infer<typeof pingSchema>;

export const pongSchema = z.strictObject({
  sentAt: z.number().int().nonnegative(),
  receivedAt: z.number().int().nonnegative(),
});
export type PongPayload = z.infer<typeof pongSchema>;

/** Simple signal : le contenu se relit par l'API, qui contrôle les droits. */
export const sessionChangedSchema = z.strictObject({
  sessionId: z.uuid(),
  state: z.enum(SESSION_STATES),
  revision: z.number().int().positive(),
});
export type SessionChanged = z.infer<typeof sessionChangedSchema>;

export const terminalChangedSchema = z.strictObject({ inMaintenance: z.boolean() });

export const queueChangedSchema = z.strictObject({ serviceId: z.uuid() });
export type QueueChanged = z.infer<typeof queueChangedSchema>;

/**
 * Contient les valeurs modifiées, pour un affichage immédiat des deux côtés. Si `revision` ne suit
 * pas celle déjà connue, le client a manqué un message : il relit le formulaire.
 */
export const formChangedSchema = z.strictObject({
  formId: z.uuid(),
  revision: z.number().int().positive(),
  holder: z.enum(FORM_HOLDERS),
  confirmed: z.boolean(),
  /** L'opérateur a autorisé la saisie vocale. */
  voiceEnabled: z.boolean(),
  values: z.record(
    z.string(),
    z.strictObject({
      value: z.unknown(),
      source: z.string(),
      confidence: z.number().nullable(),
      validationStatus: z.string(),
      uncertain: z.boolean(),
      revision: z.number().int().positive(),
    }),
  ),
});
export type FormChanged = z.infer<typeof formChangedSchema>;

export const commandChangedSchema = z.strictObject({
  commandId: z.uuid(),
  status: z.enum(COMMAND_STATUSES),
});
export type CommandChanged = z.infer<typeof commandChangedSchema>;
