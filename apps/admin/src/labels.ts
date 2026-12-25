import type { CaseDetail, CaseStatus, TransmissionStatus } from '@citipod/shared';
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
