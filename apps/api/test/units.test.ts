import { SESSION_STATES } from '@citipod/shared';
import { resolveRequestId, safePath } from '../src/common/logging.js';
import { SessionState } from '#prisma/enums.js';
import { RealtimeGateway } from '../src/realtime/realtime.gateway.js';
import { isOriginAllowed } from '../src/realtime/redis-io.adapter.js';

describe('modèle de données', () => {
  it('garde les mêmes états de session que les contrats partagés', () => {
    expect(Object.values(SessionState)).toEqual([...SESSION_STATES]);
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
  const gateway = new RealtimeGateway();

  it('répond pong', () => {
    expect(gateway.ping(null, { sentAt: 42 })).toEqual({
      event: 'pong',
      data: { sentAt: 42, receivedAt: expect.any(Number) },
    });
  });

  it('refuse un message invalide', () => {
    expect(() => gateway.ping(null, { sentAt: 'x' })).toThrow('Message invalide');
  });

  it('refuse une origine inconnue', () => {
    expect(isOriginAllowed('http://pirate.test', ['http://a.test'])).toBe(false);
    expect(isOriginAllowed('http://a.test', ['http://a.test'])).toBe(true);
    expect(isOriginAllowed(undefined, ['http://a.test'])).toBe(true);
  });
});
