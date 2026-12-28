import type { CommandStatus, SessionView } from '@citipod/shared';
import type { IconName } from '@citipod/ui';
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

export const COMMANDS: Record<CommandStatus, string> = {
  AWAITING_CONSENT: 'Le citoyen doit accepter la photo',
  PENDING: 'Envoyé à la borne',
  RECEIVED: 'Reçu par la borne',
  ACCEPTED: 'Accepté',
  RUNNING: 'En cours…',
  COMPLETED: 'Terminé',
  DEVICE_UNAVAILABLE: 'Le périphérique ne répond pas',
  REFUSED: 'Refusé par la borne',
  FAILED: 'Le périphérique a échoué, réessayez',
  EXPIRED: 'Pas de réponse à temps',
};

/** Panne annoncée par l'appareil lui-même : l'opérateur peut dire quoi faire. */
export const DEVICE_ERRORS: Record<string, string> = {
  PAPER_EMPTY: 'L’imprimante n’a plus de papier',
  PAPER_JAM: 'Du papier est coincé dans l’imprimante',
  COVER_OPEN: 'Le capot de l’imprimante est ouvert',
  INK_EMPTY: 'L’imprimante n’a plus d’encre',
  PRINTER_STOPPED: 'L’imprimante est arrêtée',
  PRINT_TIMEOUT: 'L’impression n’a pas abouti à temps, elle est annulée',
  PRINTER_REFUSED: 'L’imprimante a refusé le document',
  SCANNER_REFUSED: 'Le scanner a refusé la demande',
  CAMERA_UNAVAILABLE: 'La caméra de la borne ne répond pas',
  UNSUPPORTED_FORMAT: 'L’imprimante ne sait pas lire ce document',
  SCANNER_BUSY: 'Le scanner est déjà occupé',
  SCANNER_EMPTY: 'Aucun document dans le scanner',
  SCAN_TIMEOUT: 'La numérisation n’a pas abouti à temps',
};

/** Ce que le citoyen doit faire pendant ce temps. */
export const WAITING_FOR: Record<string, string> = {
  scan: 'Demandez au citoyen de poser le document sur le scanner.',
  capture: 'Demandez au citoyen de regarder la caméra.',
  print: 'Les feuilles sortent sur la borne.',
};

export const DEVICES: Record<string, { name: string; icon: IconName }> = {
  SCANNER: { name: 'Scanner', icon: 'scanner' },
  CAMERA: { name: 'Caméra', icon: 'photo_camera' },
  PRINTER: { name: 'Imprimante', icon: 'print' },
};
