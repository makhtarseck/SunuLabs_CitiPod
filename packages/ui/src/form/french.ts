import type { CaseStatus } from '@citipod/shared';
import type { FormLabels } from './fields.js';

/** Textes pour le personnel, dont les écrans sont en français. */
export const FORM_LABELS: FormLabels = {
  language: 'fr',
  yes: 'Oui',
  no: 'Non',
  empty: 'À remplir',
  choose: 'Choisir',
  day: 'Jour',
  month: 'Mois',
  year: 'Année',
  line: 'Adresse',
  city: 'Ville',
  region: 'Région',
  provided: 'Fourni',
  errors: {
    invalid: 'Valeur incorrecte',
    too_short: 'Texte trop court',
    too_long: 'Texte trop long',
    too_small: 'Valeur trop petite',
    too_big: 'Valeur trop grande',
    future: 'Date dans le futur',
    integer: 'Nombre entier attendu',
  },
};

export const CASE_STATES: Record<CaseStatus, string> = {
  DRAFT: 'En cours',
  AWAITING_DOCUMENTS: 'Sauvegardé',
  AWAITING_VALIDATION: 'À valider par l’administration',
  SUBMITTED: 'Transmis',
  IN_PROGRESS: 'En traitement',
  APPROVED: 'Accepté',
  REJECTED: 'Refusé',
  DOCUMENT_AVAILABLE: 'Document disponible',
  CLOSED: 'Clos',
};
