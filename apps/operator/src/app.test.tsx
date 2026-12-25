import {
  formDefinitionSchema,
  type FormView,
  type OperatorStatus,
  type Role,
  type SessionState,
  type SessionView,
} from '@citipod/shared';
import { AuthContext } from '@citipod/ui/auth';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app.js';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }),
}));
vi.mock('@citipod/ui/video', () => ({
  CallView: ({ path, onEnd }: { path: string; onEnd: () => void }) => (
    <button onClick={onEnd}>appel {path}</button>
  ),
}));

const config = {
  apiUrl: 'http://api.test',
  keycloakUrl: 'http://auth.test',
  keycloakRealm: 'citipod',
  keycloakClientId: 'citipod-staff',
};
const uuid = (n: number) => `1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4be${n}`;
const NOW = '2026-01-01T12:00:00.000Z';
const me = { id: uuid(1), displayName: 'Moi' };
const colleague = { id: uuid(2), displayName: 'Collègue' };
const sessionIn = (state: SessionState, extra: Partial<SessionView> = {}): SessionView => ({
  id: uuid(3),
  state,
  resumeState: null,
  revision: 1,
  language: 'wo',
  stateChangedAt: NOW,
  queuedAt: NOW,
  connectedAt: null,
  service: {
    id: uuid(4),
    name: { fr: 'Extrait de naissance' },
    administration: { name: 'Mairie' },
  },
  operator: me,
  guest: null,
  guestJoinedAt: null,
  terminal: { code: 'BORNE-1', center: { name: 'Centre test', city: 'Dakar' } },
  waiting: null,
  ...extra,
});
const service = (n: number, name: string) => ({
  id: uuid(n),
  category: 'etat-civil',
  name,
  description: null,
  feeAmount: 0,
  requiredDocuments: [{ code: 'cni', label: 'Pièce d’identité', mandatory: true }],
});

const formIn = (extra: Partial<FormView> = {}): FormView => ({
  id: uuid(9),
  revision: 3,
  holder: 'CITIZEN',
  confirmedAt: null,
  template: { id: uuid(9), name: { fr: 'Demande d’extrait' } },
  definition: formDefinitionSchema.parse({
    sections: [
      {
        key: 'main',
        title: { fr: 'Demandeur' },
        fields: [
          { key: 'name', type: 'text', label: { fr: 'Nom' }, required: true },
          { key: 'birth', type: 'date', label: { fr: 'Naissance' }, required: true },
          { key: 'certified', type: 'confirmation', label: { fr: 'Je certifie' }, required: true },
        ],
      },
    ],
  }),
  values: { birth: { value: '1990-05-12', revision: 1 } },
  case: {
    reference: 'CP-AAAA-BBBB-CCCC',
    status: 'DRAFT',
    savedAt: null,
    submittedAt: null,
    requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true }],
    attachments: [],
  },
  ...extra,
});

let answers: Record<string, unknown>;
let calls: string[];

const status = (value: Partial<OperatorStatus>) => {
  answers['/v1/operator'] = { available: true, session: null, invitation: null, ...value };
};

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
const click = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const expectCalls = (...expected: string[]) => waitFor(() => expect(calls).toEqual(expected));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  calls = [];
  answers = {
    '/v1/sessions': { items: [], nextCursor: null },
    '/v1/catalog/services': [service(4, 'Extrait de naissance'), service(5, 'Mariage')],
    '/v1/operator/session/colleagues': [
      { ...colleague, languages: ['fr', 'wo'], canTakeOver: true },
      { id: uuid(6), displayName: 'Autre administration', languages: ['fr'], canTakeOver: false },
    ],
    '/v1/operator/session/form': { form: null },
    '/v1/operator/invitation/form': { form: null },
    '/v1/operator/session/forms': [{ id: uuid(9), name: { fr: 'Demande d’extrait' } }],
    '/v1/operator/session/commands': [],
    '/v1/operator/session/peripherals': {
      agentConnected: true,
      peripherals: [
        { id: uuid(5), type: 'SCANNER', label: 'Scanner', status: 'READY', operation: 'scan' },
      ],
    },
    '/v1/queues': [
      {
        id: uuid(7),
        administrationId: uuid(8),
        isOpen: true,
        serviceName: { fr: 'Extrait de naissance' },
        routingMode: 'DEDICATED',
        waiting: 2,
        oldestQueuedAt: NOW,
        operatorsOnDuty: 3,
        operatorsFree: 1,
      },
    ],
  };
  status({});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const { pathname } = new URL(input);
      const method = init.method ?? 'GET';
      if (method !== 'GET')
        calls.push(`${method} ${pathname}${init.body ? ` ${init.body as string}` : ''}`);
      return new Response(JSON.stringify(answers[pathname] ?? {}));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('accès', () => {
  it("refuse l'application à un autre rôle, sans appeler l'API", () => {
    renderAs('technician');
    expect(screen.getByTestId('access-denied')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('protège la route /supervision', () => {
    renderAs('operator', '/supervision');
    expect(screen.getByTestId('access-denied')).toBeTruthy();
  });

  it('mène un superviseur aux files, sans lire un poste qu’il n’a pas', async () => {
    renderAs('supervisor');
    expect(await screen.findByText('1 sur 3')).toBeTruthy();
    expect(window.location.pathname).toBe('/supervision');
    const read = vi.mocked(fetch).mock.calls.map(([url]) => new URL(url as string).pathname);
    expect(read).not.toContain('/v1/operator');
  });
});

describe('poste', () => {
  it('prend des demandes, et montre qui attend, le plus ancien d’abord', async () => {
    status({ available: false });
    answers['/v1/sessions'] = {
      items: [
        sessionIn('QUEUED', { id: uuid(8), queuedAt: '2026-01-01T12:05:00.000Z', service: null }),
        sessionIn('QUEUED'),
      ],
    };
    renderAs('operator');
    await screen.findByText('2 en attente');
    expect(
      screen.getAllByRole('listitem').map((item) => item.querySelector('strong')?.textContent),
    ).toEqual(['Extrait de naissance', 'Assistance générale']);
    await click('Prendre des demandes');
    await expectCalls('PUT /v1/operator/availability {"available":true}');
  });

  it('répond à une demande', async () => {
    status({ session: sessionIn('CONNECTING') });
    renderAs('operator');
    expect(await screen.findByText('Centre test – Dakar')).toBeTruthy();
    expect(screen.queryByText(/^appel/)).toBeNull();
    await click('Répondre');
    await expectCalls('POST /v1/operator/session/accept');
  });

  it('refuse une demande en passant en pause', async () => {
    status({ session: sessionIn('CONNECTING') });
    renderAs('operator');
    await click('Refuser et passer en pause');
    await expectCalls('PUT /v1/operator/availability {"available":false}');
  });
});

describe('session', () => {
  it('ouvre l’appel, et ne termine qu’après confirmation', async () => {
    status({ session: sessionIn('CONNECTED', { connectedAt: NOW }) });
    renderAs('operator');
    expect(await screen.findByText('Pièce d’identité')).toBeTruthy();
    await click('appel /v1/operator/session/video');
    expect(calls).toEqual([]);
    await click('Terminer');
    await expectCalls('POST /v1/operator/session/close');
  });

  it('fait vérifier la personne avant de reprendre, et bloque le transfert d’ici là', async () => {
    status({ session: sessionIn('SESSION_RECOVERY') });
    renderAs('operator');
    const transfer = await screen.findByRole('button', { name: 'Transférer' });
    expect((transfer as HTMLButtonElement).disabled).toBe(true);
    await click('Oui, reprendre');
    await expectCalls('POST /v1/operator/session/resume');
  });

  it('transfère seulement à qui peut reprendre la session', async () => {
    status({ session: sessionIn('CONNECTED') });
    renderAs('operator');
    await click('Transférer');
    await screen.findByText('Collègue');
    expect(screen.queryByText('Autre administration')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Transférer' }).at(-1)!);
    await expectCalls(`POST /v1/operator/session/transfer {"operatorId":"${uuid(2)}"}`);
  });

  it('transfère à la file d’un autre service', async () => {
    status({ session: sessionIn('CONNECTED') });
    renderAs('operator');
    await click('Transférer');
    const choice = await screen.findByRole('option', { name: 'Mariage' });
    expect(screen.queryByRole('option', { name: 'Extrait de naissance' })).toBeNull();
    fireEvent.change(choice.closest('select')!, { target: { value: uuid(5) } });
    await click('Mettre dans cette file');
    await expectCalls(`POST /v1/operator/session/transfer {"serviceId":"${uuid(5)}"}`);
  });

  it('invite un collègue, puis le retire', async () => {
    status({ session: sessionIn('CONNECTED') });
    renderAs('operator');
    await click('Inviter');
    await screen.findByText('Collègue');
    status({ session: sessionIn('CONNECTED', { guest: colleague }) });
    fireEvent.click(screen.getAllByRole('button', { name: 'Inviter' })[1]!);
    expect(await screen.findByText('n’a pas encore répondu')).toBeTruthy();
    await click('Retirer');
    await expectCalls(
      `PUT /v1/operator/session/guest {"operatorId":"${uuid(2)}"}`,
      'DELETE /v1/operator/session/guest',
    );
  });

  it('rejoint l’appel d’un collègue, puis le quitte', async () => {
    const invitation = sessionIn('CONNECTED', { operator: colleague, guest: me });
    status({ invitation });
    renderAs('operator');
    await screen.findByText('Collègue vous invite dans son appel', { exact: false });
    status({ invitation: { ...invitation, guestJoinedAt: NOW } });
    await click('Rejoindre');
    await click('appel /v1/operator/invitation/video');
    await expectCalls('POST /v1/operator/invitation/accept', 'DELETE /v1/operator/invitation');
  });
});

describe('dossier', () => {
  const during = (state: SessionState, form: Partial<FormView> | null = {}) => {
    status({ session: sessionIn(state) });
    answers['/v1/operator/session/form'] = { form: form && formIn(form) };
    renderAs('operator');
  };
  const base = formIn().case;

  it('ouvre un formulaire du service', async () => {
    during('CONNECTED', null);
    await click('Ouvrir');
    await expectCalls(`POST /v1/operator/session/form {"templateId":"${uuid(9)}"}`);
  });

  it('reprend un dossier sauvegardé', async () => {
    during('CONNECTED', null);
    fireEvent.change(await screen.findByLabelText('Reprendre un dossier sauvegardé'), {
      target: { value: ' cp-aaaa-bbbb-cccc ' },
    });
    await click('Reprendre');
    await expectCalls('POST /v1/operator/session/case/resume {"reference":"cp-aaaa-bbbb-cccc"}');
  });

  it('suit la saisie du citoyen, dit ce qui manque, et prend la main', async () => {
    during('DATA_COLLECTION');
    expect(await screen.findByText('12 mai 1990')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(
      screen.getByText('Nom, Je certifie (à cocher par le citoyen), Pièce d’identité'),
    ).toBeTruthy();
    await click('Prendre la main');
    await expectCalls('PUT /v1/operator/session/form/holder {"holder":"OPERATOR"}');
  });

  it('enregistre la saisie en cours avant de passer à la vérification', async () => {
    answers['/v1/operator/session/form/values'] = { form: formIn({ holder: 'OPERATOR' }) };
    during('DATA_COLLECTION', { holder: 'OPERATOR' });
    fireEvent.change(await screen.findByLabelText(/Nom/), { target: { value: 'Ndiaye' } });
    await click('Vérifier le dossier');
    await expectCalls(
      'PUT /v1/operator/session/form/values {"changes":[{"field":"name","value":"Ndiaye","baseRevision":0}]}',
      'POST /v1/operator/session/form/review',
    );
  });

  it('n’avance pas avec une réponse fausse, et oublie l’erreur une fois corrigée', async () => {
    const values = (revision: number) => ({ form: formIn({ holder: 'OPERATOR', revision }) });
    answers['/v1/operator/session/form/values'] = values(4);
    during('DATA_COLLECTION', { holder: 'OPERATOR' });
    const day = await screen.findByLabelText('Jour');
    fireEvent.change(day, { target: { value: '45' } });
    await click('Vérifier le dossier');
    expect(await screen.findByText('Une réponse est à corriger avant de continuer')).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.change(day, { target: { value: '15' } });
    fireEvent.blur(day);
    await waitFor(() => expect(screen.queryByText(/Une réponse est à corriger/)).toBeNull());
  });

  it('numérise une pièce', async () => {
    during('DATA_COLLECTION');
    await waitFor(async () =>
      expect(
        ((await screen.findByRole('button', { name: 'Numériser' })) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await click('Numériser');
    await expectCalls(
      `POST /v1/operator/session/commands {"peripheralId":"${uuid(5)}","request":{"operation":"scan","parameters":{"target":{"kind":"SUPPORTING","code":"cni"}}}}`,
    );
  });

  it('ne transmet qu’après l’accord du citoyen', async () => {
    during('CITIZEN_CONFIRMATION');
    const submit = await screen.findByRole('button', { name: 'Transmettre le dossier' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Numériser' })).toBeNull();
  });

  it('transmet avec une clé qui empêche un double dépôt', async () => {
    during('CITIZEN_CONFIRMATION', { confirmedAt: NOW });
    await click('Transmettre le dossier');
    await waitFor(() =>
      expect(calls[0]).toMatch(/^POST \/v1\/operator\/session\/case\/submit .*"submissionKey":"/),
    );
  });

  it('affiche le numéro du dossier transmis', async () => {
    during('DOCUMENT_DELIVERY', { case: { ...base, status: 'SUBMITTED', submittedAt: NOW } });
    expect(await screen.findByText('CP-AAAA-BBBB-CCCC')).toBeTruthy();
    expect(screen.getByText('Transmis')).toBeTruthy();
  });

  it('montre le dossier à un invité, sans rien pouvoir y changer', async () => {
    status({
      invitation: sessionIn('DATA_COLLECTION', {
        operator: colleague,
        guest: me,
        guestJoinedAt: NOW,
      }),
    });
    answers['/v1/operator/invitation/form'] = { form: formIn() };
    renderAs('operator');
    expect(await screen.findByText('12 mai 1990')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /main|Numériser|Vérifier/ })).toBeNull();
  });
});
