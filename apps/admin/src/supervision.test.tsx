import type { Role } from '@citipod/shared';
import { AuthContext } from '@citipod/ui/auth';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app.js';
import { ceiling, columnsOf, duration } from './statistics.js';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }),
}));

const config = {
  apiUrl: 'http://api.test',
  keycloakUrl: 'http://auth.test',
  keycloakRealm: 'citipod',
  keycloakClientId: 'citipod-staff',
};
const uuid = (n: number) => `1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4b${n + 10}`;
const NOW = '2026-12-26T10:00:00.000Z';
const SERVICE = uuid(1);

const terminal = (n: number, extra: object = {}) => ({
  id: uuid(n),
  code: `BORNE-${n}`,
  status: 'ONLINE',
  lastSeenAt: NOW,
  agentSeenAt: NOW,
  agentVersion: '1.0.0',
  center: { id: uuid(9), name: 'Centre de Bargny', city: 'Bargny' },
  peripherals: [],
  inUse: false,
  issues: [],
  failedCommands24h: 0,
  ...extra,
});
const figures = (total: number, assisted: number) => ({
  total,
  assisted,
  abandoned: total - assisted,
  averageWaitSeconds: 95,
  averageDurationSeconds: assisted ? 3_900 : null,
});
const service = { up: true, responseMs: 12 };

let answers: Record<string, unknown>;
let asked: string[];

function renderAs(role: Role) {
  window.history.replaceState(null, '', '/supervision');
  render(
    <AuthContext
      value={{ username: 'test', roles: [role], getToken: async () => 'jeton', logout: () => {} }}
    >
      <App config={config} />
    </AuthContext>,
  );
}
const tile = (label: string) => screen.getByText(label).closest('.tile')?.textContent;
const card = async (name: string) => within(await screen.findByRole('region', { name }));

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(NOW));
  asked = [];
  answers = {
    '/v1/monitoring/services': {
      ...Object.fromEntries(
        ['postgres', 'redis', 'storage', 'worker', 'keycloak', 'video', 'voice'].map((name) => [
          name,
          service,
        ]),
      ),
      ocr: { up: false, responseMs: 3_000 },
    },
    '/v1/monitoring/terminals': {
      total: 3,
      online: 2,
      inMaintenance: 1,
      withIssues: 1,
      items: [
        terminal(2),
        terminal(3, {
          issues: ['PERIPHERAL'],
          peripherals: [
            { type: 'SCANNER', label: 'Scanner', status: 'ERROR' },
            { type: 'PRINTER', label: 'Imprimante', status: 'READY' },
          ],
        }),
        terminal(4, { status: 'MAINTENANCE' }),
      ],
    },
    '/v1/monitoring/activity': {
      sessions: [
        { state: 'QUEUED', count: 4 },
        { state: 'FORM_ACTIVE', count: 2 },
        { state: 'REVIEW', count: 1 },
      ],
      cases: [
        { status: 'SUBMITTED', count: 5 },
        { status: 'IN_PROGRESS', count: 6 },
      ],
      transmissions: [
        { status: 'FAILED', count: 1, retrying: 1 },
        { status: 'PENDING', count: 3, retrying: 2 },
      ],
    },
    '/v1/monitoring/statistics': {
      from: '2026-11-27',
      to: '2026-12-26',
      sessions: {
        ...figures(5, 4),
        byDay: [{ day: '2026-12-25', ...figures(5, 4) }],
        byService: [
          { serviceId: SERVICE, ...figures(4, 4) },
          { serviceId: null, ...figures(1, 0) },
        ],
      },
      cases: [{ status: 'SUBMITTED', count: 3 }],
    },
    '/v1/queues': [
      {
        id: uuid(5),
        administrationId: uuid(6),
        serviceId: SERVICE,
        isOpen: true,
        serviceName: { fr: 'Extrait de naissance' },
        routingMode: 'DEDICATED',
        waiting: 0,
        oldestQueuedAt: null,
        operatorsOnDuty: 0,
        operatorsFree: 0,
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const { pathname, search } = new URL(input);
      asked.push(pathname + search);
      return new Response(JSON.stringify(answers[pathname] ?? {}));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('supervision', () => {
  it('ne demande à l’API que ce que le rôle peut lire', async () => {
    renderAs('technician');
    expect(await screen.findByText('BORNE-2')).toBeTruthy();
    expect(asked.sort()).toEqual(['/v1/monitoring/services', '/v1/monitoring/terminals']);
    cleanup();
    asked = [];
    renderAs('supervisor');
    expect(await screen.findByText('Sessions par jour')).toBeTruthy();
    expect(asked.some((path) => /services|terminals/.test(path))).toBe(false);
    expect(screen.queryByText('Bornes en service')).toBeNull();
  });

  it('montre les bornes en difficulté, avec ce qu’il faut réparer', async () => {
    renderAs('technician');
    const fleet = await card('Bornes en service');
    expect(await fleet.findByText('2 sur 3')).toBeTruthy();
    fireEvent.click(fleet.getByRole('button', { name: 'En difficulté' }));
    expect(fleet.queryByText('BORNE-2')).toBeNull();
    const row = within(fleet.getByRole('row', { name: /BORNE-3/ }));
    expect(row.getByText('Scanner : en panne')).toBeTruthy();
    expect(row.queryByText(/Imprimante/)).toBeNull();
    expect(row.getByRole('link').getAttribute('href')).toBe(`/bornes/${uuid(3)}`);
    fireEvent.click(fleet.getByRole('button', { name: 'En maintenance' }));
    expect(fleet.getByRole('row', { name: /BORNE-4/ })).toBeTruthy();
  });

  it('nomme le service en panne', async () => {
    renderAs('technician');
    const platform = await card('Services de la plateforme');
    const item = (await platform.findByText('Lecture des pièces')).closest('li');
    expect(item?.textContent).toBe('Lecture des piècesEn panne');
    expect(platform.getAllByText('Disponible')).toHaveLength(7);
  });

  it('résume l’activité en cours', async () => {
    renderAs('agency_admin');
    expect(await screen.findByText('Citoyens en attente')).toBeTruthy();
    expect(tile('Citoyens en attente')).toBe('Citoyens en attente4');
    expect(tile('Avec un opérateur')).toBe('Avec un opérateur3');
    expect(tile('Dossiers déposés')).toContain('5et 6 en cours');
    expect(tile('Envois en échec')).toContain('1et 2 en nouvelle tentative');
  });
});

describe('statistiques', () => {
  it('filtre par période et par service', async () => {
    renderAs('supervisor');
    await screen.findByText('Sessions par jour');
    expect(asked).toContain('/v1/monitoring/statistics?from=2026-11-27');
    fireEvent.change(screen.getByLabelText('Période'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Service'), { target: { value: SERVICE } });
    await waitFor(() =>
      expect(asked).toContain(`/v1/monitoring/statistics?from=2026-12-20&serviceId=${SERVICE}`),
    );
  });

  it('n’envoie pas une période à l’envers', async () => {
    renderAs('supervisor');
    fireEvent.change(await screen.findByLabelText('Période'), { target: { value: 'autre' } });
    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2026-12-27' } });
    expect(await screen.findByText(/date de début/)).toBeTruthy();
    expect(asked.some((path) => path.includes('from=2026-12-27'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Du'), { target: { value: '2024-01-01' } });
    expect(await screen.findByText(/un an au plus/)).toBeTruthy();
    expect(asked.some((path) => path.includes('from=2024'))).toBe(false);
  });

  it('donne les chiffres du graphique au clavier et dans un tableau', async () => {
    renderAs('supervisor');
    const chart = await screen.findByRole('slider', { name: 'Sessions par jour' });
    fireEvent.focus(chart);
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart.getAttribute('aria-valuetext')).toBe(
      '25 décembre 2026 : sessions 5, reçues 4, abandonnées 1',
    );
    expect(screen.getByText('5 sessions')).toBeTruthy();
    const general = screen.getByRole('row', { name: /Aide générale/ });
    expect(general.textContent).toContain('2 minAucune mesure');
  });

  it('dit quand il n’y a rien à montrer', async () => {
    answers['/v1/monitoring/statistics'] = {
      from: '2026-11-27',
      to: '2026-12-26',
      sessions: { ...figures(0, 0), averageWaitSeconds: null, byDay: [], byService: [] },
      cases: [],
    };
    renderAs('supervisor');
    expect(await screen.findByText('Aucune session sur cette période.')).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('regroupe une longue période par semaine, sans perdre de session', () => {
    const day = (name: string) => ({ day: name, ...figures(3, 2) });
    const byDay = [day('2026-01-01'), day('2026-01-07'), day('2026-01-08'), day('2026-03-31')];
    const weeks = columnsOf('2026-01-01', '2026-03-31', byDay);
    expect(weeks).toHaveLength(13);
    expect(weeks[0]).toMatchObject({ from: '2026-01-01', to: '2026-01-07', total: 6 });
    expect(weeks.at(-1)).toMatchObject({ from: '2026-03-26', to: '2026-03-31', total: 3 });
    expect(columnsOf('2026-01-01', '2026-01-03', byDay).map(({ total }) => total)).toEqual([
      3, 0, 0,
    ]);
  });

  it('écrit des durées et une échelle lisibles', () => {
    expect([null, 45, 95, 3_900].map(duration)).toEqual([
      'Aucune mesure',
      '45 s',
      '2 min',
      '1 h 05',
    ]);
    expect([1, 5, 10, 11, 230].map(ceiling)).toEqual([2, 6, 10, 20, 400]);
  });
});
