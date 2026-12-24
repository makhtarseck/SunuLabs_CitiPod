/**
 * États d'une session (cahier des charges, §9).
 * Les transitions seront contrôlées par le backend, dans le module `sessions`.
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
