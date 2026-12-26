import type { FieldType } from './forms.js';

/** Pièces d'identité lues par CitiPod Identity Reader (§4.9). */
export const IDENTITY_DOCUMENTS = [
  'NATIONAL_ID',
  'ECOWAS_ID',
  'PASSPORT',
  'DRIVING_LICENCE',
] as const;

/** `OTHER` : tout autre justificatif, sans valeur d'identité. */
export const DOCUMENT_TYPES = [...IDENTITY_DOCUMENTS, 'OTHER'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Formats enregistrés par les navigateurs, plus le WAV. */
export const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/wav'] as const;
export type AudioType = (typeof AUDIO_TYPES)[number];
/** Une minute de parole en WAV 16 kHz. Limite reprise dans Nginx. */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

/** Ce qu'est devenue une information lue ou entendue. */
export const READING_OUTCOMES = [
  /** Dans le champ, en attente de confirmation. */
  'FILLED',
  /** Le champ contient déjà une valeur saisie ou confirmée : elle est gardée. */
  'KEPT',
  /** Refusée par les règles du champ. */
  'INVALID',
  /** Le champ n'est pas affiché. */
  'HIDDEN',
  /** Aucun champ n'attend cette information. */
  'UNMATCHED',
] as const;
export type ReadingOutcome = (typeof READING_OUTCOMES)[number];

/** Champs qu'un texte lu ou entendu peut remplir. La confirmation reste un acte du citoyen. */
const READABLE: readonly FieldType[] = [
  'text',
  'number',
  'date',
  'address',
  'phone',
  'email',
  'select',
  'checkbox',
  'idReference',
];
export const isReadable = (type: FieldType): boolean => READABLE.includes(type);
