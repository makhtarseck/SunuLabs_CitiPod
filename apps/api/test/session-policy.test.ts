import {
  type Candidate,
  DELAYS,
  estimateWait,
  isEligible,
  nextStep,
  speaks,
  type Watched,
} from '../src/modules/sessions/session-policy.js';

const now = new Date('2026-12-25T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('affectation', () => {
  const operator: Candidate = { administrationId: 'a', languages: ['fr'], serviceIds: ['s'] };
  const shared: Candidate = { ...operator, administrationId: null };
  const dedicated = { administrationId: 'a', routingMode: 'DEDICATED' } as const;

  it('réserve un service dédié aux opérateurs habilités de son administration', () => {
    expect(isEligible(operator, 's', dedicated)).toBe(true);
    expect(isEligible(shared, 's', dedicated)).toBe(false);
    expect(isEligible({ ...operator, serviceIds: [] }, 's', dedicated)).toBe(false);
  });

  it('ouvre un service mutualisé à tout opérateur habilité', () => {
    const mutual = { ...dedicated, routingMode: 'SHARED' } as const;
    expect(isEligible(shared, 's', mutual)).toBe(true);
    expect(isEligible({ ...shared, serviceIds: ['autre'] }, 's', mutual)).toBe(false);
  });

  it('confie l’assistance générale aux opérateurs mutualisés', () => {
    expect(isEligible(shared, null, null)).toBe(true);
    expect(isEligible(operator, null, null)).toBe(false);
  });

  it('exige la langue du citoyen, puis élargit après deux minutes', () => {
    const wolof = (wait: number) => ({ language: 'wo', queuedAt: ago(wait) });
    expect(speaks(operator, { language: 'fr', queuedAt: now }, now)).toBe(true);
    expect(speaks(operator, wolof(1_000), now)).toBe(false);
    expect(speaks(operator, wolof(DELAYS.language + 1), now)).toBe(true);
  });

  it('n’annonce aucun délai quand personne n’est en service', () => {
    expect(estimateWait(3, 2, 600)).toBe(900);
    expect(estimateWait(1, 0, 600)).toBeNull();
  });
});

describe('délais et déconnexions', () => {
  const step = (watched: Partial<Watched>) =>
    nextStep(
      {
        state: 'CONNECTED',
        stateChangedAt: ago(1_000),
        operatorId: 'o',
        terminalSeenAt: now,
        operatorSeenAt: now,
        serviceActive: true,
        ...watched,
      },
      now,
    );
  const gone = ago(DELAYS.presence + 1);

  it.each<[string, Partial<Watched>, string | null]>([
    ['rien si tout le monde est là', {}, null],
    ['une courte absence est ignorée', { terminalSeenAt: ago(10_000) }, null],
    ['borne partie', { terminalSeenAt: gone }, 'CONNECTION_LOST'],
    ['opérateur parti', { operatorSeenAt: gone }, 'OPERATOR_DISCONNECTED'],
    ['borne revenue', { state: 'CONNECTION_LOST' }, 'SESSION_RECOVERY'],
    [
      'borne jamais revenue',
      { state: 'CONNECTION_LOST', terminalSeenAt: gone, stateChangedAt: ago(DELAYS.recovery + 1) },
      'SESSION_CANCELLED',
    ],
    ['opérateur revenu', { state: 'OPERATOR_DISCONNECTED' }, 'SESSION_RECOVERY'],
    [
      'opérateur remplacé',
      {
        state: 'OPERATOR_DISCONNECTED',
        operatorSeenAt: gone,
        stateChangedAt: ago(DELAYS.operatorReturn + 1),
      },
      'QUEUED',
    ],
    ['pas de réponse', { state: 'CONNECTING', stateChangedAt: ago(DELAYS.answer + 1) }, 'QUEUED'],
    [
      'service fermé',
      { state: 'QUEUED', operatorId: null, serviceActive: false },
      'SERVICE_UNAVAILABLE',
    ],
    [
      'choix abandonné',
      { state: 'SERVICE_SELECTION', operatorId: null, stateChangedAt: ago(DELAYS.selection + 1) },
      'SESSION_CANCELLED',
    ],
    [
      'nettoyage fini',
      { state: 'SESSION_CLOSING', stateChangedAt: ago(DELAYS.closing + 1) },
      'IDLE',
    ],
  ])('%s', (_label, watched, expected) => {
    expect(step(watched)?.to ?? null).toBe(expected);
  });
});
