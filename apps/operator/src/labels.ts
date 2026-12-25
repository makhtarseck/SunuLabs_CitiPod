import type { CaseStatus, CommandStatus, SessionView } from '@citipod/shared';
import type { FormLabels } from '@citipod/ui/form';
import type { CallLabels } from '@citipod/ui/video';

export const LANGUAGES: Record<string, string> = { fr: 'Français', wo: 'Wolof', en: 'Anglais' };

export const STATES: Partial<Record<SessionView['state'], string>> = {
  CONNECTED: 'En communication',
  FORM_ACTIVE: 'Formulaire ouvert',
  DATA_COLLECTION: 'Saisie en cours',
  REVIEW: 'Vérification',
  CITIZEN_CONFIRMATION: 'Accord du citoyen attendu',
  SUBMISSION: 'Transmission du dossier',
  DOCUMENT_DELIVERY: 'Remise des documents',
  DEVICE_ERROR: 'Problème de périphérique',
  CONNECTION_LOST: 'Borne déconnectée',
  OPERATOR_DISCONNECTED: 'Reprise à confirmer',
  SESSION_RECOVERY: 'Reprise à confirmer',
};

export const CALL: CallLabels = {
  title: 'Appel vidéo',
  citizen: 'Citoyen',
  self: 'Vous',
  microphone: 'Micro',
  camera: 'Caméra',
  speaker: 'Son',
  end: 'Terminer',
  connecting: 'Ouverture de l’appel…',
  reconnecting: 'Reconnexion à l’appel…',
  waiting: 'Le citoyen arrive…',
  elsewhere: 'L’appel est ouvert dans une autre fenêtre',
  resumeHere: 'Reprendre ici',
  deviceProblem: 'La caméra ou le micro ne répond pas. Vérifiez l’autorisation du navigateur.',
  allowSound: 'Activer le son',
};

/** Une demande sans service est une demande d'aide générale. */
export const serviceOf = ({ service }: Pick<SessionView, 'service'>): string =>
  service?.name.fr ?? 'Assistance générale';

export const placeOf = ({ terminal: { center } }: Pick<SessionView, 'terminal'>): string =>
  center.city ? `${center.name} – ${center.city}` : center.name;

export const FORM: FormLabels = {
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

export const COMMANDS: Record<CommandStatus, string> = {
  AWAITING_CONSENT: 'Attend l’accord du citoyen',
  PENDING: 'Envoyé à la borne',
  RECEIVED: 'Reçu par la borne',
  ACCEPTED: 'Accepté',
  RUNNING: 'Numérisation…',
  COMPLETED: 'Terminé',
  DEVICE_UNAVAILABLE: 'Scanner indisponible',
  REFUSED: 'Refusé',
  FAILED: 'La numérisation a échoué',
  EXPIRED: 'Pas de réponse à temps',
};
