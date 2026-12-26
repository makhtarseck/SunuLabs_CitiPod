import type { CaseStatus, DocumentType } from '@citipod/shared';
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
  pending: {
    title: 'Réponses remplies automatiquement',
    hint: 'Relisez-les avec le citoyen. Corrigez, ou confirmez.',
    confirmSure: 'Confirmer les réponses fiables',
    confirm: 'Exact',
    read: 'Lu sur la pièce.',
    heard: 'Entendu.',
    uncertain: 'Incertain, à vérifier.',
    unconfirmed: 'à confirmer',
    failed: 'Non confirmé : relisez la réponse, elle a pu changer',
  },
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

export const DOCUMENT_NAMES: Record<DocumentType, string> = {
  NATIONAL_ID: 'Carte nationale d’identité',
  ECOWAS_ID: 'Carte d’identité CEDEAO',
  PASSPORT: 'Passeport',
  DRIVING_LICENCE: 'Permis de conduire',
  OTHER: 'Autre justificatif',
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
