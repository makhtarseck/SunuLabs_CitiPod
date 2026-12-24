import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, RequireRole } from './auth/index.js';
import { ApiStatus } from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const body = (status: 'ok' | 'error', s3: 'up' | 'down') =>
  JSON.stringify({ status, checks: { postgres: 'up', redis: 'up', s3 } });

describe('ApiStatus', () => {
  it.each([
    ['ok', () => Promise.resolve(new Response(body('ok', 'up')))],
    ['degraded', () => Promise.resolve(new Response(body('error', 'down'), { status: 503 }))],
    ['unreachable', () => Promise.reject(new TypeError('réseau'))],
  ])('affiche l’état %s', async (state, fetchMock) => {
    vi.stubGlobal('fetch', vi.fn(fetchMock));
    render(<ApiStatus apiUrl="http://api.test" />);
    await waitFor(() =>
      expect(screen.getByTestId('api-status').getAttribute('data-state')).toBe(state),
    );
  });
});

describe('RequireRole', () => {
  const renderAs = (role: 'operator' | 'agency_admin') =>
    render(
      <AuthContext
        value={{ username: 'test', roles: [role], getToken: async () => '', logout: () => {} }}
      >
        <RequireRole allowed={['agency_admin']}>contenu réservé</RequireRole>
      </AuthContext>,
    );

  it('masque le contenu sans le bon rôle', () => {
    renderAs('operator');
    expect(screen.queryByText('contenu réservé')).toBeNull();
    expect(screen.getByTestId('access-denied')).toBeTruthy();
  });

  it('affiche le contenu avec le bon rôle', () => {
    renderAs('agency_admin');
    expect(screen.getByText('contenu réservé')).toBeTruthy();
  });
});
