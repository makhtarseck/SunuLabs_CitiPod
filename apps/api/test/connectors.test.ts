import { canReachCase } from '@citipod/shared';
import { SimulatedConnector } from '../src/modules/connectors/simulated.connector.js';
import { statisticsSchema } from '../src/modules/monitoring/monitoring.service.js';
import { issuesOf } from '../src/modules/monitoring/terminal-health.js';

it('un statut peut en sauter d’autres, jamais revenir en arrière', () => {
  expect(canReachCase('SUBMITTED', 'DOCUMENT_AVAILABLE')).toBe(true);
  expect(canReachCase('SUBMITTED', 'CLOSED')).toBe(true);
  expect(canReachCase('APPROVED', 'IN_PROGRESS')).toBe(false);
  expect(canReachCase('REJECTED', 'DOCUMENT_AVAILABLE')).toBe(false);
  expect(canReachCase('CLOSED', 'CLOSED')).toBe(false);
});

it('l’administration simulée numérote toujours pareil, et délivre un spécimen', async () => {
  const simulated = new SimulatedConnector();
  const submission = {
    reference: 'CP-1',
    submittedAt: new Date(),
    service: 's',
    fields: {},
    attachments: [],
  };
  const { externalReference } = await simulated.submit(submission);
  expect(await simulated.submit(submission)).toEqual({ externalReference });
  const after = (seconds: number) =>
    simulated.track(externalReference, new Date(Date.now() - seconds * 1_000));
  expect((await after(1)).status).toBe('SUBMITTED');
  expect((await after(7)).status).toBe('IN_PROGRESS');
  expect((await after(12)).status).toBe('APPROVED');
  const { status, documents } = await after(20);
  expect(status).toBe('DOCUMENT_AVAILABLE');
  expect((await documents![0]!.read()).subarray(0, 5).toString()).toBe('%PDF-');
});

it('diagnostique une borne', () => {
  const now = new Date();
  const old = new Date(now.getTime() - 60_000);
  const terminal = { status: 'ONLINE', lastSeenAt: now, agentSeenAt: now, peripherals: [] };
  expect(issuesOf(terminal, now)).toEqual([]);
  expect(issuesOf({ ...terminal, peripherals: [{ status: 'BUSY' }] }, now)).toEqual([]);
  const broken = { ...terminal, peripherals: [{ status: 'ERROR' }] };
  expect(issuesOf(broken, now)).toEqual(['PERIPHERAL']);
  expect(issuesOf({ ...broken, lastSeenAt: old, agentSeenAt: old }, now)).toEqual([
    'OFFLINE',
    'AGENT_OFFLINE',
  ]);
  expect(issuesOf({ ...broken, status: 'MAINTENANCE' }, now)).toEqual([]);
});

it('borne la période des statistiques', () => {
  const { from, to } = statisticsSchema.parse({ to: '2026-12-25' });
  expect([from, to]).toEqual(['2026-11-26', '2026-12-25']);
  for (const period of [
    { from: '2026-12-26', to: '2026-12-25' },
    { from: '2025-01-01', to: '2026-12-25' },
    { from: 'hier' },
  ])
    expect(statisticsSchema.safeParse(period).success).toBe(false);
});
