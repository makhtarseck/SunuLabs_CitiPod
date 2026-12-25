import { isAssisted, type SessionState } from '@citipod/shared';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** Règles de temps du parcours. Un seul endroit pour les ajuster. */
export const DELAYS = {
  /** Sans signe de vie depuis ce délai, une borne ou un opérateur est considéré comme parti. */
  presence: 30 * SECOND,
  /** Temps laissé à l'opérateur pour accepter une demande. */
  answer: 30 * SECOND,
  /** Attente du retour de l'opérateur avant de confier le citoyen à un autre. */
  operatorReturn: MINUTE,
  /** Attente du retour de la borne, puis de la confirmation de reprise. */
  recovery: 5 * MINUTE,
  /** Citoyen parti sans choisir de service. */
  selection: 10 * MINUTE,
  /** Nettoyage de la borne après la clôture. */
  closing: 30 * SECOND,
  /** Au-delà, on propose aussi un opérateur qui ne parle pas la langue choisie. */
  language: 2 * MINUTE,
} as const;

/** Durée supposée d'un accompagnement, tant qu'un service n'a pas d'historique. */
export const DEFAULT_DURATION_SECONDS = 600;

export interface RoutedService {
  administrationId: string;
  routingMode: 'DEDICATED' | 'SHARED';
}

export interface Candidate {
  administrationId: string | null;
  languages: readonly string[];
  serviceIds: readonly string[];
}

/** Habilité sur le service, ou mutualisé pour l'assistance générale. Suffit pour être invité. */
export function isAuthorized(operator: Candidate, serviceId: string | null): boolean {
  return serviceId ? operator.serviceIds.includes(serviceId) : operator.administrationId === null;
}

/**
 * Un opérateur peut-il recevoir cette demande ?
 * DEDICATED : habilité, et rattaché à l'administration du service (configuration A).
 * SHARED : habilité, quel que soit son rattachement (configuration B).
 * Sans service (assistance générale) : opérateur mutualisé.
 */
export function isEligible(
  operator: Candidate,
  serviceId: string | null,
  service: RoutedService | null,
): boolean {
  if (!isAuthorized(operator, serviceId)) return false;
  if (!service) return true;
  return service.routingMode === 'SHARED' || operator.administrationId === service.administrationId;
}

export const speaks = (
  operator: Candidate,
  session: { language: string; queuedAt: Date | null },
  now: Date,
): boolean =>
  operator.languages.includes(session.language) || elapsed(session.queuedAt, now) > DELAYS.language;

/** Null si personne n'est en service : mieux vaut le dire que promettre un délai. */
export function estimateWait(position: number, operators: number, duration: number): number | null {
  return operators > 0 ? Math.round((position * duration) / operators) : null;
}

export const elapsed = (since: Date | null, now: Date): number =>
  since ? now.getTime() - since.getTime() : Number.POSITIVE_INFINITY;

export const isPresent = (lastSeenAt: Date | null, now: Date): boolean =>
  elapsed(lastSeenAt, now) <= DELAYS.presence;

export interface Watched {
  state: SessionState;
  stateChangedAt: Date;
  operatorId: string | null;
  terminalSeenAt: Date | null;
  operatorSeenAt: Date | null;
  serviceActive: boolean;
}

export interface Step {
  to: SessionState;
  reason: string;
  /** L'opérateur est remis en pause : il n'a pas répondu ou a disparu. */
  pauseOperator?: boolean;
}

/** Changement dû au temps ou à une déconnexion, ou null si rien n'est à faire. */
export function nextStep(session: Watched, now: Date): Step | null {
  const { state, operatorId } = session;
  const age = elapsed(session.stateChangedAt, now);
  const terminalGone = !isPresent(session.terminalSeenAt, now);
  const operatorGone = operatorId !== null && !isPresent(session.operatorSeenAt, now);
  const lost: Step = { to: 'CONNECTION_LOST', reason: 'terminal_lost' };
  const expired: Step = { to: 'SESSION_CANCELLED', reason: 'expired' };

  switch (state) {
    case 'SESSION_CLOSING':
      return age > DELAYS.closing ? { to: 'IDLE', reason: 'expired' } : null;
    case 'CONNECTION_LOST':
      if (!terminalGone) return { to: 'SESSION_RECOVERY', reason: 'terminal_returned' };
      return age > DELAYS.recovery ? expired : null;
    case 'SERVICE_SELECTION':
    case 'SERVICE_UNAVAILABLE':
      if (terminalGone) return lost;
      return age > DELAYS.selection ? expired : null;
    case 'QUEUED':
      if (terminalGone) return lost;
      return session.serviceActive ? null : { to: 'SERVICE_UNAVAILABLE', reason: 'service_closed' };
    case 'CONNECTING':
      if (terminalGone) return lost;
      return operatorGone || age > DELAYS.answer
        ? { to: 'QUEUED', reason: 'no_answer', pauseOperator: true }
        : null;
    case 'OPERATOR_DISCONNECTED':
      if (terminalGone) return lost;
      if (!operatorGone) return { to: 'SESSION_RECOVERY', reason: 'operator_returned' };
      return age > DELAYS.operatorReturn
        ? { to: 'QUEUED', reason: 'operator_lost', pauseOperator: true }
        : null;
    case 'SESSION_RECOVERY':
      if (terminalGone) return lost;
      if (operatorGone) return { to: 'OPERATOR_DISCONNECTED', reason: 'operator_lost' };
      return age > DELAYS.recovery ? expired : null;
    default:
      if (!isAssisted(state)) return null;
      if (terminalGone) return lost;
      return operatorGone ? { to: 'OPERATOR_DISCONNECTED', reason: 'operator_lost' } : null;
  }
}
