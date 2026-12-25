import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BackendProvider } from './backend.js';
import { formatElapsed, useAction } from './hooks.js';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('affiche une durée, jamais négative', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  expect(formatElapsed('2026-01-01T11:57:45Z', now)).toBe('02:15');
  expect(formatElapsed('2026-01-01T10:58:59Z', now)).toBe('1:01:01');
  expect(formatElapsed('2026-01-01T12:00:03Z', now)).toBe('00:00');
  expect(formatElapsed(null, now)).toBe('00:00');
});

it('une action ne part qu’une fois, donne le refus, et fait relire l’état', async () => {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ message: 'Déjà prise' }), { status: 409 }),
  );
  vi.stubGlobal('fetch', fetch);
  const after = vi.fn();
  function Accept() {
    const { run, error } = useAction((api) => api.send('POST', '/x'), after);
    return <button onClick={() => run()}>{error?.message ?? 'Accepter'}</button>;
  }
  render(
    <BackendProvider apiUrl="http://api.test" getToken={async () => 'jeton'}>
      <Accept />
    </BackendProvider>,
  );
  const button = screen.getByRole('button');
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(button.textContent).toBe('Déjà prise'));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(after).toHaveBeenCalledTimes(1);
});
