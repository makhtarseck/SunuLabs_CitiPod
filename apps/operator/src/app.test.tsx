import type { Role } from '@citipod/shared';
import { AuthContext } from '@citipod/ui/auth';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './app.js';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }),
}));

const config = {
  apiUrl: 'http://api.test',
  keycloakUrl: 'http://auth.test',
  keycloakRealm: 'citipod',
  keycloakClientId: 'citipod-staff',
};
const ready = { status: 'ok', checks: { postgres: 'up', redis: 'up', s3: 'up' } };

function renderAs(role: Role, path = '/') {
  window.history.replaceState(null, '', path);
  render(
    <AuthContext
      value={{ username: 'test', roles: [role], getToken: async () => 'jeton', logout: () => {} }}
    >
      <App config={config} />
    </AuthContext>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(ready))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("affiche l'accueil et l'état de l'API au bon rôle", async () => {
  renderAs('operator');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Console opérateur');
  await waitFor(() => expect(screen.getByText("L'API répond")).toBeTruthy());
  await waitFor(() => expect(screen.getByText("Rôle confirmé par l'API")).toBeTruthy());
});

it("refuse l'application à un autre rôle, sans appeler l'API", () => {
  renderAs('technician');
  expect(screen.getByTestId('access-denied')).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it('protège la route /supervision', () => {
  renderAs('operator', '/supervision');
  expect(screen.getByTestId('access-denied')).toBeTruthy();
});
