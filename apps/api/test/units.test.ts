import { FORM_HOLDERS, SESSION_STATES } from '@citipod/shared';
import { scopeOf } from '../src/auth/principal.js';
import { resolveRequestId, safePath } from '../src/common/logging.js';
import { FormHolder, SessionState } from '#prisma/enums.js';
import { isOriginAllowed } from '../src/realtime/redis-io.adapter.js';

describe('modèle de données', () => {
  it('garde les mêmes états de session que les contrats partagés', () => {
    expect(Object.values(SessionState)).toEqual([...SESSION_STATES]);
  });

  it('garde les mêmes détenteurs de formulaire que les contrats partagés', () => {
    expect(Object.values(FormHolder)).toEqual([...FORM_HOLDERS]);
  });
});

describe('journaux', () => {
  it('retire les paramètres de la requête', () => {
    expect(safePath('/v1/cases?nom=Ndiaye')).toBe('/v1/cases');
  });

  it('conserve un identifiant sain et remplace les autres', () => {
    expect(resolveRequestId('abcdef0123456789')).toBe('abcdef0123456789');
    expect(resolveRequestId('x\n{"faux":"journal"}')).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('temps réel', () => {
  it('refuse une origine inconnue', () => {
    expect(isOriginAllowed('http://pirate.test', ['http://a.test'])).toBe(false);
    expect(isOriginAllowed('http://a.test', ['http://a.test'])).toBe(true);
    expect(isOriginAllowed(undefined, ['http://a.test'])).toBe(true);
  });
});

describe('périmètre d’une identité', () => {
  const staff = {
    kind: 'staff',
    userId: 'u',
    roles: ['operator'],
    administrationId: null,
    administrationIds: ['a'],
    serviceIds: [],
  } as const;

  it('ne donne toute la plateforme qu’à super_admin', () => {
    expect(scopeOf(staff)).toEqual({ kind: 'administrations', administrationIds: ['a'] });
    expect(scopeOf({ ...staff, roles: ['super_admin'] })).toEqual({ kind: 'platform' });
    expect(scopeOf({ kind: 'terminal', terminalId: 't', centerId: 'c' })).toEqual({
      kind: 'terminal',
      terminalId: 't',
    });
  });
});
