import { describe, expect, it } from 'vitest';
import {
  ADMIN_APP_ROLES,
  authenticatedConfigSchema,
  canTransition,
  hasAnyRole,
  isRole,
  NOMINAL_SESSION_STATES,
  pingSchema,
  SESSION_STATES,
  SESSION_TRANSITIONS,
  type SessionState,
} from './index.js';

describe('contrats partagés', () => {
  it('déclare chaque état de session une seule fois', () => {
    expect(new Set(SESSION_STATES).size).toBe(SESSION_STATES.length);
    expect(SESSION_STATES).toHaveLength(19);
  });

  it('permet le parcours nominal complet, et refuse les raccourcis', () => {
    const path: readonly SessionState[] = [...NOMINAL_SESSION_STATES, 'IDLE'];
    path.slice(1).forEach((to, index) => expect(canTransition(path[index]!, to)).toBe(true));
    expect(canTransition('QUEUED', 'CONNECTED')).toBe(false);
    expect(canTransition('CONNECTED', 'SUBMISSION')).toBe(false);
    // Un dossier en cours de transmission ne peut être ni annulé ni transféré.
    expect(canTransition('SUBMISSION', 'SESSION_CANCELLED')).toBe(false);
    expect(canTransition('SUBMISSION', 'QUEUED')).toBe(false);
  });

  it('atteint chaque état, et permet de terminer depuis chacun', () => {
    const reach = (start: SessionState) => {
      const seen = new Set<SessionState>([start]);
      for (const state of seen) SESSION_TRANSITIONS[state].forEach((next) => seen.add(next));
      return seen;
    };
    expect(reach('IDLE').size).toBe(SESSION_STATES.length);
    for (const state of SESSION_STATES) {
      const reached = reach(state);
      expect(reached.has('SESSION_CANCELLED') || reached.has('IDLE')).toBe(true);
    }
  });

  it('refuse le back-office à un opérateur', () => {
    expect(hasAnyRole(['operator'], ADMIN_APP_ROLES)).toBe(false);
    expect(hasAnyRole(['agency_admin'], ADMIN_APP_ROLES)).toBe(true);
  });

  it('ignore les rôles inconnus', () => {
    expect(isRole('offline_access')).toBe(false);
  });

  it('refuse un ping invalide ou enrichi de champs inconnus', () => {
    expect(pingSchema.safeParse({ sentAt: 1 }).success).toBe(true);
    expect(pingSchema.safeParse({ sentAt: 'x' }).success).toBe(false);
    expect(pingSchema.safeParse({ sentAt: 1, nom: 'x' }).success).toBe(false);
  });

  it('refuse une configuration incomplète', () => {
    expect(authenticatedConfigSchema.safeParse({ apiUrl: 'http://api.test' }).success).toBe(false);
  });
});
