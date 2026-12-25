/**
 * États d'une session (cahier des charges, §9).
 * Seul le backend applique les transitions, dans le module `sessions`.
 */
export const NOMINAL_SESSION_STATES = [
  'IDLE',
  'SERVICE_SELECTION',
  'QUEUED',
  'CONNECTING',
  'CONNECTED',
  'FORM_ACTIVE',
  'DATA_COLLECTION',
  'REVIEW',
  'CITIZEN_CONFIRMATION',
  'SUBMISSION',
  'DOCUMENT_DELIVERY',
  'SESSION_CLOSING',
] as const;

export const ALTERNATE_SESSION_STATES = [
  'CONNECTION_LOST',
  'OPERATOR_DISCONNECTED',
  'DEVICE_ERROR',
  'SERVICE_UNAVAILABLE',
  'PAYMENT_FAILED',
  'SESSION_CANCELLED',
  'SESSION_RECOVERY',
] as const;

export const SESSION_STATES = [...NOMINAL_SESSION_STATES, ...ALTERNATE_SESSION_STATES] as const;

export type SessionState = (typeof SESSION_STATES)[number];

/** Un opérateur accompagne le citoyen. */
export const ASSISTED_SESSION_STATES = [
  'CONNECTED',
  'FORM_ACTIVE',
  'DATA_COLLECTION',
  'REVIEW',
  'CITIZEN_CONFIRMATION',
  'SUBMISSION',
  'DOCUMENT_DELIVERY',
  'DEVICE_ERROR',
  'PAYMENT_FAILED',
] as const satisfies readonly SessionState[];

const INTERRUPTIONS = ['CONNECTION_LOST', 'OPERATOR_DISCONNECTED'] as const;

/** Toujours possible pendant l'accompagnement, sauf les exceptions ci-dessous. */
const COMMON = [...INTERRUPTIONS, 'DEVICE_ERROR', 'SESSION_CLOSING'] as const;
/** Exclu pendant et après la transmission : le dossier est déjà parti. */
const BEFORE_SUBMISSION = [...COMMON, 'QUEUED', 'SESSION_CANCELLED'] as const;

/** Transitions autorisées. Toute autre est refusée par le backend. */
export const SESSION_TRANSITIONS: Record<SessionState, readonly SessionState[]> = {
  IDLE: ['SERVICE_SELECTION'],
  SERVICE_SELECTION: ['QUEUED', 'CONNECTION_LOST', 'SESSION_CANCELLED'],
  QUEUED: [
    'CONNECTING',
    // Changement de file décidé par la supervision.
    'QUEUED',
    'SERVICE_SELECTION',
    'SERVICE_UNAVAILABLE',
    'CONNECTION_LOST',
    'SESSION_CANCELLED',
  ],
  CONNECTING: ['CONNECTED', 'QUEUED', 'CONNECTION_LOST', 'SESSION_CANCELLED'],
  // Remise d'un document déjà délivré, sans nouveau formulaire.
  CONNECTED: ['FORM_ACTIVE', 'DOCUMENT_DELIVERY', ...BEFORE_SUBMISSION],
  FORM_ACTIVE: ['DATA_COLLECTION', 'CONNECTED', ...BEFORE_SUBMISSION],
  DATA_COLLECTION: ['REVIEW', 'FORM_ACTIVE', ...BEFORE_SUBMISSION],
  REVIEW: ['CITIZEN_CONFIRMATION', 'DATA_COLLECTION', ...BEFORE_SUBMISSION],
  CITIZEN_CONFIRMATION: ['SUBMISSION', 'REVIEW', 'DATA_COLLECTION', ...BEFORE_SUBMISSION],
  SUBMISSION: ['DOCUMENT_DELIVERY', 'REVIEW', 'PAYMENT_FAILED', ...COMMON],
  DOCUMENT_DELIVERY: ['FORM_ACTIVE', ...COMMON],
  SESSION_CLOSING: ['IDLE'],
  CONNECTION_LOST: ['SESSION_RECOVERY', 'SESSION_CLOSING', 'SESSION_CANCELLED'],
  OPERATOR_DISCONNECTED: [
    'SESSION_RECOVERY',
    'QUEUED',
    'CONNECTION_LOST',
    'SESSION_CLOSING',
    'SESSION_CANCELLED',
  ],
  DEVICE_ERROR: [
    ...ASSISTED_SESSION_STATES.filter((state) => state !== 'DEVICE_ERROR'),
    ...BEFORE_SUBMISSION,
  ],
  SERVICE_UNAVAILABLE: ['SERVICE_SELECTION', 'CONNECTION_LOST', 'SESSION_CANCELLED'],
  PAYMENT_FAILED: ['SUBMISSION', ...BEFORE_SUBMISSION],
  SESSION_CANCELLED: [],
  SESSION_RECOVERY: [
    'SERVICE_SELECTION',
    'QUEUED',
    'SERVICE_UNAVAILABLE',
    ...ASSISTED_SESSION_STATES,
    ...INTERRUPTIONS,
    'SESSION_CLOSING',
    'SESSION_CANCELLED',
  ],
};

export function canTransition(from: SessionState, to: SessionState): boolean {
  return SESSION_TRANSITIONS[from].includes(to);
}

export function isAssisted(state: SessionState): boolean {
  return (ASSISTED_SESSION_STATES as readonly SessionState[]).includes(state);
}
