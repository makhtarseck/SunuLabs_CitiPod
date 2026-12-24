import { describe, expect, it } from 'vitest';
import {
  ADMIN_APP_ROLES,
  authenticatedConfigSchema,
  hasAnyRole,
  isRole,
  pingSchema,
  SESSION_STATES,
} from './index.js';

describe('contrats partagés', () => {
  it('déclare chaque état de session une seule fois', () => {
    expect(new Set(SESSION_STATES).size).toBe(SESSION_STATES.length);
    expect(SESSION_STATES).toHaveLength(19);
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
