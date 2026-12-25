import type { SessionState, SessionView } from '@citipod/shared';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentToken } from './agent-token.js';
import { App } from './app.js';
import en from './i18n/en.json';
import fr from './i18n/fr.json';
import { i18n } from './i18n/index.js';
import wo from './i18n/wo.json';

const socket = vi.hoisted(() => ({
  listeners: new Map<string, () => void>(),
  on(name: string, listener: () => void) {
    this.listeners.set(name, listener);
  },
  connect: () => {},
  disconnect: () => {},
}));
vi.mock('socket.io-client', () => ({ io: () => socket }));
vi.mock('@citipod/ui/video', () => ({
  CallView: ({ path, onEnd }: { path: string; onEnd: () => void }) => (
    <button onClick={onEnd}>appel {path}</button>
  ),
}));

const config = { apiUrl: 'http://api.test', agentUrl: 'http://agent.test' };
const SERVICE = '7d5f0c1e-3a0b-4a53-9d8e-2f4f5d6c7b8a';
const catalog = [
  {
    id: SERVICE,
    category: 'etat-civil',
    name: 'Extrait de naissance',
    description: null,
    feeAmount: 500,
    requiredDocuments: [{ code: 'cni', label: 'Pièce d’identité', mandatory: true }],
  },
];
const NOW = '2026-01-01T12:00:00.000Z';
const sessionIn = (state: SessionState, extra: Partial<SessionView> = {}): SessionView => ({
  id: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
  state,
  resumeState: null,
  revision: 1,
  language: 'fr',
  stateChangedAt: NOW,
  queuedAt: NOW,
  connectedAt: null,
  service: {
    id: SERVICE,
    name: { fr: 'Extrait de naissance', en: 'Birth certificate' },
    administration: { name: 'Mairie' },
  },
  operator: null,
  guest: null,
  guestJoinedAt: null,
  terminal: { code: 'BORNE-1', center: { name: 'Centre test', city: null } },
  waiting: null,
  ...extra,
});
const operator = { id: '9b2f0c1e-3a0b-4a53-9d8e-2f4f5d6c7b8a', displayName: 'Opérateur' };

/** API simulée : `state.session` est ce que la borne relit, `calls` ce qu'elle a demandé. */
let state: { session: SessionView | null; down: boolean };
let calls: string[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(async () => {
  await i18n.changeLanguage('fr');
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  state = { session: null, down: false };
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const { host, pathname } = new URL(input);
      if (host === 'agent.test')
        return json({ accessToken: 'jeton', expiresAt: Date.now() + 900_000 });
      if (state.down) return json({}, 503);
      const method = init.method ?? 'GET';
      if (method !== 'GET')
        calls.push(`${method} ${pathname}${init.body ? ` ${init.body as string}` : ''}`);
      if (pathname === '/v1/catalog/services') return json(catalog);
      return json({ session: state.session });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const click = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const show = (session: SessionView | null) => {
  state.session = session;
  render(<App config={config} />);
};

describe('accueil', () => {
  it('annonce si la borne est reliée à l’API', async () => {
    show(null);
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(
      'Bienvenue sur CitiPod',
    );
    act(() => socket.listeners.get('connect')?.());
    expect(screen.getByTestId('connection').textContent).toBe('Connecté');
    act(() => socket.listeners.get('disconnect')?.());
    expect(screen.getByTestId('connection').textContent).toBe('Connexion perdue');
  });

  it('change de langue, avec repli en français pour le wolof', async () => {
    show(null);
    await click('English');
    await waitFor(() => expect(screen.getByText('Welcome to CitiPod')).toBeTruthy());
    expect(document.documentElement.lang).toBe('en');
    await click('Wolof');
    await waitFor(() => expect(screen.getByText('Dalal ak jàmm ci CitiPod')).toBeTruthy());
    expect(screen.getByText('Données protégées et confidentielles')).toBeTruthy();
  });

  it('dit que la borne est indisponible quand l’API ne répond pas', async () => {
    state.down = true;
    show(null);
    expect(await screen.findByText('Borne momentanément indisponible')).toBeTruthy();
  });

  it('n’enregistre rien avant la demande d’un opérateur, dans la langue choisie', async () => {
    show(null);
    await click(/État civil/);
    await click(/Extrait de naissance/);
    expect(screen.getByText('Pièce d’identité')).toBeTruthy();
    expect(calls).toEqual([]);
    await click(/Continuer avec un opérateur/);
    await waitFor(() =>
      expect(calls).toEqual([
        'POST /v1/terminal/session {"language":"fr"}',
        `PUT /v1/terminal/session/queue {"serviceId":"${SERVICE}","language":"fr"}`,
      ]),
    );
  });

  it('demande une aide générale sans choisir de service', async () => {
    show(null);
    await click(/Besoin d’aide/);
    await waitFor(() =>
      expect(calls[1]).toBe('PUT /v1/terminal/session/queue {"serviceId":null,"language":"fr"}'),
    );
  });

  it('revient à l’accueil en français quand le citoyen est parti', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    show(null);
    const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    await later(0);
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    await later(0);
    fireEvent.click(screen.getByRole('button', { name: /Civil/ }));
    await later(60_000);
    fireEvent.pointerDown(window);
    await later(60_000);
    expect(screen.queryByText('Bienvenue sur CitiPod')).toBeNull();
    await later(30_000);
    expect(screen.getByText('Bienvenue sur CitiPod')).toBeTruthy();
  });
});

describe('session', () => {
  it('montre la place et le délai, et permet de quitter la file', async () => {
    show(sessionIn('QUEUED', { waiting: { position: 7, estimatedSeconds: 290 } }));
    expect(await screen.findByText('7')).toBeTruthy();
    expect(screen.getByText('≈ 5 min')).toBeTruthy();
    await click(/choisir un autre service/);
    await waitFor(() => expect(calls).toEqual(['DELETE /v1/terminal/session/queue']));
  });

  it('prévient quand aucun opérateur n’est en service', async () => {
    show(sessionIn('QUEUED', { waiting: { position: 1, estimatedSeconds: null } }));
    expect(await screen.findByText(/Aucun opérateur n’est en service/)).toBeTruthy();
  });

  it('ouvre l’appel, et demande confirmation avant de le terminer', async () => {
    show(sessionIn('CONNECTED', { operator }));
    await click('appel /v1/terminal/session/video');
    expect(calls).toEqual([]);
    await click('Terminer');
    await waitFor(() => expect(calls).toEqual(['POST /v1/terminal/session/cancel']));
  });

  it('garde l’appel ouvert pendant une coupure', async () => {
    show(sessionIn('SESSION_RECOVERY', { operator }));
    expect(await screen.findByText('appel /v1/terminal/session/video')).toBeTruthy();
    expect(screen.getByText(/L’opérateur va reprendre/)).toBeTruthy();
  });

  it('demande si le citoyen est toujours là quand il n’avait pas d’opérateur', async () => {
    show(sessionIn('SESSION_RECOVERY'));
    await click('Oui, reprendre');
    await waitFor(() => expect(calls).toEqual(['POST /v1/terminal/session/resume']));
  });

  it('reprend la langue de la session après un rechargement', async () => {
    show(sessionIn('QUEUED', { language: 'en' }));
    expect(await screen.findByText('Birth certificate')).toBeTruthy();
  });

  it('rend la borne après la fin, sans rien garder à l’écran', async () => {
    show(sessionIn('SESSION_CLOSING', { language: 'en', operator }));
    await screen.findByText('Finish');
    state.session = null;
    await click('Finish');
    expect(await screen.findByText('Bienvenue sur CitiPod')).toBeTruthy();
    expect(calls).toEqual(['POST /v1/terminal/session/cleaned']);
  });
});

describe('traductions', () => {
  const keys = (node: object, prefix = ''): string[] =>
    Object.entries(node).flatMap(([key, value]) =>
      typeof value === 'object' ? keys(value as object, `${prefix}${key}.`) : `${prefix}${key}`,
    );

  it('l’anglais est complet, et aucune langue n’a de texte orphelin', () => {
    expect(keys(en).sort()).toEqual(keys(fr).sort());
    expect(keys(wo).filter((key) => !keys(fr).includes(key))).toEqual([]);
  });
});

describe('jeton de la borne', () => {
  const answer = (accessToken: string, seconds: number) =>
    new Response(JSON.stringify({ accessToken, expiresAt: Date.now() + seconds * 1_000 }));

  it('le demande une fois, puis de nouveau avant son expiration', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(answer('premier', 300))
      .mockResolvedValueOnce(answer('second', 900));
    vi.stubGlobal('fetch', fetch);
    const getToken = agentToken(config.agentUrl);
    expect(await Promise.all([getToken(), getToken()])).toEqual(['premier', 'premier']);
    expect(await getToken()).toBe('premier');
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 280_000);
    expect(await getToken()).toBe('second');
  });

  it('redemande après un échec', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(answer('jeton', 300)),
    );
    const getToken = agentToken(config.agentUrl);
    await expect(getToken()).rejects.toThrow('503');
    expect(await getToken()).toBe('jeton');
  });
});
