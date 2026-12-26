import type {
  CaseDetail,
  CaseStatus,
  FormVersion,
  PERIPHERAL_TYPES,
  Role,
  ROUTING_MODES,
  TransmissionStatus,
} from '@citipod/shared';
import type { Status } from '@citipod/ui';
import { CASE_STATES } from '@citipod/ui/form';

/** Pour l'administration qui reçoit, un dossier transmis est un dossier déposé chez elle. */
export const STATES: Record<CaseStatus, string> = { ...CASE_STATES, SUBMITTED: 'Déposé' };

export const CASE_TONES: Record<CaseStatus, Status> = {
  DRAFT: 'neutral',
  AWAITING_DOCUMENTS: 'neutral',
  AWAITING_VALIDATION: 'warning',
  SUBMITTED: 'warning',
  IN_PROGRESS: 'neutral',
  APPROVED: 'success',
  REJECTED: 'error',
  DOCUMENT_AVAILABLE: 'success',
  CLOSED: 'neutral',
};

export const TRANSMISSIONS: Record<TransmissionStatus, string> = {
  PENDING: 'Envoi en cours',
  SENT: 'Suivi par l’administration',
  DONE: 'Traité par l’administration',
  FAILED: 'Envoi en échec',
};

/** Consultations : utiles pour un contrôle, mais elles noieraient les étapes du dossier. */
export const VIEWS: readonly string[] = ['case.viewed', 'case.document_viewed', 'case.looked_up'];

const EVENTS: Record<string, string> = {
  'case.saved': 'Dossier sauvegardé',
  'case.resumed': 'Dossier repris',
  'case.submitted': 'Dossier déposé',
  'case.updated': 'Informations mises à jour',
  'case.document_added': 'Pièce ajoutée',
  'case.document_removed': 'Pièce retirée',
  'case.document_delivered': 'Document délivré ajouté',
  'case.delivered': 'Document remis au citoyen',
  'case.transmitted': 'Envoyé au système de l’administration',
  'case.transmission_failed': 'Envoi en échec',
  'case.transmission_retried': 'Envoi relancé',
  'case.viewed': 'Dossier consulté',
  'case.document_viewed': 'Pièce consultée',
  'case.looked_up': 'Consulté au guichet',
};

export function eventLabel({ action, metadata }: CaseDetail['history'][number]): string {
  const to = metadata?.['to'];
  if (action === 'case.status_changed' && typeof to === 'string' && to in STATES)
    return `Statut : ${STATES[to as CaseStatus]}`;
  return EVENTS[action] ?? action;
}

export const dateTime = (value: string): string =>
  new Date(value).toLocaleString('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Dakar',
  });

export const time = (value: string): string =>
  new Date(value).toLocaleTimeString('fr-FR', { timeStyle: 'short', timeZone: 'Africa/Dakar' });

/** Les deux organisations prévues : une équipe par administration, ou une équipe commune. */
export const ROUTING: Record<(typeof ROUTING_MODES)[number], string> = {
  DEDICATED: 'Opérateurs de l’administration',
  SHARED: 'Opérateurs mutualisés',
};

/** Familles que la borne sait illustrer et traduire. */
const CATEGORIES: Record<string, string> = {
  'etat-civil': 'État civil',
  identite: 'Identité et passeport',
  justice: 'Justice',
  impots: 'Impôts et domaines',
  education: 'Éducation',
  'protection-sociale': 'Protection sociale',
  entrepreneuriat: 'Entrepreneuriat',
};
export const CATEGORY_CODES = Object.keys(CATEGORIES);
export const categoryName = (code: string) => CATEGORIES[code] ?? code;

export const ROLE_NAMES: Record<Role, string> = {
  super_admin: 'Super administrateur',
  agency_admin: 'Administrateur d’agence',
  supervisor: 'Superviseur',
  technician: 'Technicien',
  operator: 'Opérateur',
};

/** État d'un formulaire, d'après son brouillon et sa version en service. */
export function versionState(versions: readonly Pick<FormVersion, 'version' | 'status'>[]): string {
  const find = (status: FormVersion['status']) =>
    versions.find((item) => item.status === status)?.version;
  const [published, draft] = [find('PUBLISHED'), find('DRAFT')];
  return (
    [published && `Version ${published} en service`, draft && `Brouillon ${draft}`]
      .filter(Boolean)
      .join(' · ') || 'Vide'
  );
}

export const PERIPHERALS: Record<(typeof PERIPHERAL_TYPES)[number], string> = {
  SCANNER: 'Scanner',
  PRINTER: 'Imprimante',
  CAMERA: 'Caméra',
  CARD_READER: 'Lecteur de carte',
  FINGERPRINT_READER: 'Lecteur d’empreinte',
};

export const PERIPHERAL_STATES = {
  READY: { label: 'Prêt', tone: 'success' },
  BUSY: { label: 'Occupé', tone: 'neutral' },
  UNAVAILABLE: { label: 'Indisponible', tone: 'warning' },
  ERROR: { label: 'En panne', tone: 'error' },
} as const;
