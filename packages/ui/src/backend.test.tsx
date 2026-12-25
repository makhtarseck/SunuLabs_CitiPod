import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, createApiClient } from './api/client.js';
import { BackendProvider, useConnection, useResource } from './backend.js';

type Listener = (payload?: unknown) => void;
const fake = vi.hoisted(() => {
  const listeners = new Map<string, Listener>();
  return {
    listeners,
    options: {} as { auth?: (send: (data: object) => void) => void },
    socket: {
      on: (name: string, listener: Listener) => void listeners.set(name, listener),
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
  };
});
vi.mock('socket.io-client', () => ({
  io: (_url: string, options: typeof fake.options) => {
    fake.options = options;
    return fake.socket;
  },
}));
const emit = (name: string, payload?: unknown) => act(() => fake.listeners.get(name)?.(payload));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const schema = z.object({ count: z.number() });
const getToken = async () => 'jeton';

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('client d’API', () => {
  const api = createApiClient('http://api.test', getToken);
  const failure = (promise: Promise<unknown>) =>
    promise.then(
      () => expect.unreachable(),
      (error: unknown) => error as ApiError,
    );

  it('joint le jeton et valide la réponse', async () => {
    const fetch = vi.fn().mockImplementation(async () => json({ count: 2, extra: true }));
    vi.stubGlobal('fetch', fetch);
    expect(await api.get('/x', schema)).toEqual({ count: 2 });
    expect(fetch.mock.calls[0]?.[1].headers.Authorization).toBe('Bearer jeton');
    await api.send('POST', '/x', { a: 1 });
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', body: '{"a":1}' });
  });

  it('ne reprend pas les valeurs reçues quand la réponse est inattendue', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ count: 'Awa Ndiaye' })),
    );
    const error = await failure(api.get('/x', schema));
    expect([error.status, error.message]).toEqual([502, 'Réponse inattendue du service']);
  });

  it('distingue un refus d’une panne', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json({ message: 'Session terminée' }, 409))
        .mockResolvedValueOnce(new Response('<html>', { status: 503 }))
        .mockRejectedValueOnce(new TypeError('réseau')),
    );
    const refused = await failure(api.get('/x', schema));
    expect([refused.message, refused.temporary]).toEqual(['Session terminée', false]);
    expect((await failure(api.get('/x', schema))).temporary).toBe(true);
    const down = await failure(api.get('/x', schema));
    expect([down.status, down.temporary]).toEqual([0, true]);
  });
});

describe('temps réel', () => {
  const load = vi.fn();
  const REFRESH = ['queue.changed'] as const;
  function Screen() {
    const { data, error } = useResource<number>(load, REFRESH);
    return (
      <p>
        {useConnection()} {data ?? 'rien'} {error?.message}
      </p>
    );
  }
  const show = () =>
    render(
      <BackendProvider apiUrl="http://api.test" getToken={getToken}>
        <Screen />
      </BackendProvider>,
    );

  it('présente un jeton neuf à chaque connexion', async () => {
    load.mockResolvedValue(1);
    show();
    const send = vi.fn();
    fake.options.auth?.(send);
    await waitFor(() => expect(send).toHaveBeenCalledWith({ token: 'jeton' }));
  });

  it('se reconnecte seul, de moins en moins souvent', () => {
    vi.useFakeTimers();
    load.mockResolvedValue(1);
    show();
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
    emit('connect_error');
    act(() => vi.advanceTimersByTime(1_000));
    expect(fake.socket.connect).toHaveBeenCalledTimes(2);
    emit('connect_error');
    act(() => vi.advanceTimersByTime(900));
    expect(fake.socket.connect).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(1_100));
    expect(fake.socket.connect).toHaveBeenCalledTimes(3);
  });

  it('se rétablit seul d’une panne brève, sans insister après un refus', async () => {
    vi.useFakeTimers();
    load
      .mockRejectedValueOnce(new ApiError(503, 'panne'))
      .mockResolvedValueOnce(1)
      .mockRejectedValue(new ApiError(403, 'refus'));
    show();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(/panne/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(screen.queryByText(/panne/)).toBeNull();
    emit('connect');
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText(/refus/)).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('relit à chaque signal valable et à chaque retour, en gardant la dernière valeur', async () => {
    let value = 0;
    load.mockImplementation(async () => (value += 1));
    show();
    await screen.findByText('connecting 1');
    emit('connect');
    await screen.findByText('online 2');
    emit('queue.changed', { serviceId: '01a2ae23-ba81-734e-a28e-1e30ef0c277f' });
    await screen.findByText('online 3');
    emit('queue.changed', { serviceId: 'invalide' });
    load.mockRejectedValue(new Error('panne'));
    emit('queue.changed', { serviceId: '01a2ae23-ba81-734e-a28e-1e30ef0c277f' });
    await screen.findByText('online 3 Erreur inattendue');
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('ignore une réponse ancienne arrivée après une plus récente', async () => {
    const answers: ((value: number) => void)[] = [];
    load.mockImplementation(() => new Promise<number>((resolve) => answers.push(resolve)));
    show();
    emit('connect');
    expect(answers).toHaveLength(2);
    await act(async () => answers[1]?.(2));
    await act(async () => answers[0]?.(1));
    expect(screen.getByText('online 2')).toBeTruthy();
  });

  it('se ferme avec l’écran, sans nouvelle tentative', () => {
    vi.useFakeTimers();
    load.mockResolvedValue(1);
    show().unmount();
    fake.listeners.get('disconnect')?.();
    vi.advanceTimersByTime(60_000);
    expect(fake.socket.disconnect).toHaveBeenCalledOnce();
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
  });
});
