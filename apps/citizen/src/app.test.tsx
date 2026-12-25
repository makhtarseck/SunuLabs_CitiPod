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

const config = { apiUrl: 'http://api.test', agentUrl: 'http://agent.test' };

beforeEach(async () => {
  await i18n.changeLanguage('fr');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('accueil', () => {
  it('annonce si la borne est reliée à l’API', () => {
    render(<App config={config} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bienvenue sur CitiPod');
    act(() => socket.listeners.get('connect')?.());
    expect(screen.getByTestId('connection').textContent).toBe('Connecté');
    act(() => socket.listeners.get('disconnect')?.());
    expect(screen.getByTestId('connection').textContent).toBe('Connexion perdue');
  });

  it('change de langue, avec repli en français pour le wolof', async () => {
    render(<App config={config} />);
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() => expect(screen.getByText('Welcome to CitiPod')).toBeTruthy());
    expect(document.documentElement.lang).toBe('en');
    fireEvent.click(screen.getByRole('button', { name: 'Wolof' }));
    await waitFor(() => expect(screen.getByText('Dalal ak jàmm ci CitiPod')).toBeTruthy());
    expect(screen.getByText('Données protégées et confidentielles')).toBeTruthy();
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
