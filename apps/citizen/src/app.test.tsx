import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './app.js';
import { i18n } from './i18n/index.js';

const ready = { status: 'ok', checks: { postgres: 'up', redis: 'up', s3: 'up' } };

beforeEach(async () => {
  await i18n.changeLanguage('fr');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(ready))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("affiche le nom et l'état de l'API", async () => {
  render(<App config={{ apiUrl: 'http://api.test' }} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bienvenue sur CitiPod');
  await waitFor(() => expect(screen.getByText('Le service est disponible')).toBeTruthy());
});

it('change de langue, avec repli en français pour le wolof', async () => {
  render(<App config={{ apiUrl: 'http://api.test' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'English' }));
  await waitFor(() => expect(screen.getByText('Welcome to CitiPod')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Wolof' }));
  await waitFor(() => expect(screen.getByText('Dalal ak jàmm ci CitiPod')).toBeTruthy());
  expect(screen.getByText('Choisissez votre langue')).toBeTruthy();
});
