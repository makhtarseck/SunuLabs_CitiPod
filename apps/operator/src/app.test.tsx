import {
  formDefinitionSchema,
  type FormValue,
  type FormView,
  type OperatorStatus,
  type Role,
  type SessionState,
  type SessionView,
} from '@citipod/shared';
import { AuthContext } from '@citipod/ui/auth';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app.js';

const socket = vi.hoisted(() => ({
  listeners: [] as { name: string; listener: (payload: unknown) => void }[],
  on(name: string, listener: (payload: unknown) => void) {
    this.listeners.push({ name, listener });
  },
  emit(name: string, payload: unknown) {
    for (const item of this.listeners) if (item.name === name) item.listener(payload);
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

const typed = (value: unknown, extra: Partial<FormValue> = {}): FormValue => ({
  value,
  revision: 1,
  source: 'CITIZEN',
  validationStatus: 'CONFIRMED',
  uncertain: false,
  ...extra,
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
  voiceEnabled: false,
  values: { birth: typed('1990-05-12') },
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
        { id: uuid(6), type: 'CAMERA', label: 'Caméra', status: 'READY', operation: 'capture' },
        { id: uuid(7), type: 'PRINTER', label: 'Imprimante', status: 'READY', operation: 'print' },
      ],
    },
    '/v1/queues': [
      {
        id: uuid(7),
        administrationId: uuid(8),
        serviceId: uuid(9),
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

  it.each([
    ['clôturée à la borne', false],
    ['terminée par l’opérateur', true],
  ])('explique la disparition de l’appel seulement s’il ne l’a pas voulue : %s', async (_, own) => {
    status({ session: sessionIn('DOCUMENT_DELIVERY') });
    renderAs('operator');
    const call = await screen.findByText('appel /v1/operator/session/video');
    if (own) {
      fireEvent.click(call);
      status({});
      await click('Terminer');
    } else {
      status({});
      act(() => socket.emit('session.changed', { sessionId: uuid(1), state: 'IDLE', revision: 2 }));
    }
    await screen.findByText('Disponibilité');
    expect(screen.queryByText('La session est terminée') === null).toBe(own);
  });

  it('dit quoi faire quand l’imprimante est bloquée, et cache l’appareil remplacé', async () => {
    status({ session: sessionIn('DOCUMENT_DELIVERY') });
    answers['/v1/operator/session/form'] = {
      form: formIn({ case: { ...formIn().case, status: 'SUBMITTED', submittedAt: NOW } }),
    };
    answers['/v1/operator/session/commands'] = [
      {
        id: uuid(3),
        operation: 'print',
        status: 'FAILED',
        errorCode: 'PAPER_EMPTY',
        parameters: { document: 'receipt' },
      },
    ];
    const printer = { type: 'PRINTER', operation: 'print' };
    answers['/v1/operator/session/peripherals'] = {
      agentConnected: true,
      peripherals: [
        { ...printer, id: uuid(6), label: 'Imprimante simulée', status: 'UNAVAILABLE' },
        { ...printer, id: uuid(7), label: 'Imprimante réseau', status: 'READY' },
      ],
    };
    renderAs('operator');
    expect(await screen.findByText('L’imprimante n’a plus de papier')).toBeTruthy();
    expect(await screen.findAllByText('Imprimante')).toHaveLength(1);
    expect(screen.getByText('Prêt')).toBeTruthy();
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

  const LOOKUP = 'POST /v1/operator/session/case/lookup {"reference":"cp-aaaa-bbbb-cccc"}';
  const lookUp = async (status: string, serviceId = uuid(4)) => {
    answers['/v1/operator/session/case/lookup'] = {
      reference: 'CP-AAAA-BBBB-CCCC',
      status,
      statusNote: status === 'REJECTED' ? 'Pièce périmée' : null,
      submittedAt: NOW,
      service: { id: serviceId, name: { fr: 'Extrait' } },
    };
    during('CONNECTED', null);
    fireEvent.change(await screen.findByLabelText('Numéro de dossier'), {
      target: { value: ' cp-aaaa-bbbb-cccc ' },
    });
    await click('Rechercher');
  };

  it('reprend un dossier sauvegardé', async () => {
    await lookUp('AWAITING_DOCUMENTS');
    await click('Reprendre ce dossier');
    await expectCalls(
      LOOKUP,
      'POST /v1/operator/session/case/resume {"reference":"CP-AAAA-BBBB-CCCC"}',
    );
  });

  it('remet un document seulement après avoir vérifié l’identité', async () => {
    await lookUp('DOCUMENT_AVAILABLE');
    const deliver = await screen.findByRole('button', { name: 'Remettre le document' });
    expect((deliver as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(deliver);
    await expectCalls(
      LOOKUP,
      'POST /v1/operator/session/case/deliver {"reference":"CP-AAAA-BBBB-CCCC","identityVerified":true}',
    );
  });

  it('dit où en est un dossier, sans action quand il n’y en a pas', async () => {
    await lookUp('REJECTED');
    expect(await screen.findByText('Pièce périmée')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Reprendre|Remettre/ })).toBeNull();
  });

  it('renvoie vers le bon service', async () => {
    await lookUp('DOCUMENT_AVAILABLE', uuid(5));
    expect(await screen.findByText('Dossier d’un autre service')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remettre le document' })).toBeNull();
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

  const command = (operation: string, status: string, parameters: object, errorCode?: string) => ({
    id: uuid(1),
    operation,
    status,
    errorCode: errorCode ?? null,
    parameters,
  });
  const enabled = async (name: string) => {
    const button = (await screen.findByRole('button', { name })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
  };

  it('demande une photo, et dit quand le citoyen refuse', async () => {
    const definition = formDefinitionSchema.parse({
      sections: [
        {
          key: 'main',
          title: { fr: 'Demandeur' },
          fields: [{ key: 'portrait', type: 'photo', label: { fr: 'Portrait' }, required: true }],
        },
      ],
    });
    const target = { kind: 'FIELD', code: 'portrait' };
    answers['/v1/operator/session/commands'] = [
      command('capture', 'REFUSED', { target }, 'CITIZEN_REFUSED'),
    ];
    during('DATA_COLLECTION', { definition, values: {} });
    expect(await screen.findByText('Le citoyen a refusé la photo')).toBeTruthy();
    await enabled('Prendre la photo');
    await expectCalls(
      `POST /v1/operator/session/commands {"peripheralId":"${uuid(6)}","request":{"operation":"capture","parameters":{"target":{"kind":"FIELD","code":"portrait"}}}}`,
    );
  });

  it('demande au citoyen de photographier une pièce', async () => {
    during('DATA_COLLECTION');
    await enabled('Demander une photo');
    await expectCalls(
      'POST /v1/operator/session/commands {"request":{"operation":"photograph","parameters":{"target":{"kind":"SUPPORTING","code":"cni"}}}}',
    );
  });

  it.each([
    ['AWAITING_CONSENT', undefined, 'Photo demandée au citoyen', true],
    ['REFUSED', 'CITIZEN_REFUSED', 'Le citoyen a refusé la photo', false],
    ['DEVICE_UNAVAILABLE', 'CAMERA_UNAVAILABLE', 'La caméra de la borne ne répond pas', false],
  ])('suit la photo d’une pièce : %s', async (status, errorCode, message, waiting) => {
    const target = { kind: 'SUPPORTING', code: 'cni' };
    answers['/v1/operator/session/commands'] = [
      command('photograph', status, { target }, errorCode),
    ];
    during('DATA_COLLECTION');
    expect(await screen.findByText(message)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Demander une photo' }) as HTMLButtonElement;
    expect(button.disabled).toBe(waiting);
  });

  it('n’envoie pas deux commandes au même périphérique', async () => {
    const target = { kind: 'SUPPORTING', code: 'cni' };
    answers['/v1/operator/session/commands'] = [command('scan', 'RUNNING', { target })];
    during('DATA_COLLECTION');
    await screen.findByText('Demandez au citoyen de poser le document sur le scanner.');
    const scan = screen.getByRole('button', { name: 'Numériser' }) as HTMLButtonElement;
    expect(scan.disabled).toBe(true);
  });

  it('fait lire une pièce, et montre ce qui n’a pas été retenu', async () => {
    const definition = formDefinitionSchema.parse({
      sections: [
        {
          key: 'main',
          title: { fr: 'Demandeur' },
          fields: ['name', 'birth'].map((key) => ({
            key,
            type: key === 'name' ? 'text' : 'date',
            label: { fr: key === 'name' ? 'Nom' : 'Naissance' },
            prefill: [{ source: 'IDENTITY_DOCUMENT', name: key }],
          })),
        },
      ],
    });
    const attachments = [
      {
        id: uuid(8),
        kind: 'SUPPORTING' as const,
        code: 'cni',
        contentType: 'application/pdf',
        sizeBytes: 10,
        createdAt: NOW,
      },
    ];
    const form = { definition, case: { ...base, attachments } };
    answers['/v1/operator/session/form/extract'] = {
      form: formIn({
        ...form,
        revision: 4,
        values: {
          name: typed('Exemple', { source: 'IDENTITY_DOCUMENT', validationStatus: 'PENDING' }),
          birth: typed('1990-05-12'),
        },
      }),
      simulated: true,
      results: [
        { name: 'lastName', field: 'name', outcome: 'FILLED' },
        { name: 'birthDate', field: 'birth', outcome: 'KEPT', proposed: '2000-01-01' },
      ],
    };
    during('DATA_COLLECTION', form);
    await click('Lire');
    const choice = await screen.findByLabelText('Type de pièce');
    expect(choice.querySelectorAll('option')).toHaveLength(4);
    await click('Lire la pièce');
    expect(await screen.findByText('1 réponse à confirmer dans le formulaire')).toBeTruthy();
    expect(screen.getByText('Lecture de démonstration')).toBeTruthy();
    expect(
      screen.getByText('Naissance : réponse gardée, la pièce indique « 1 janvier 2000 »'),
    ).toBeTruthy();
    expect(screen.getByText('Nom (à confirmer)')).toBeTruthy();
    await expectCalls(
      `POST /v1/operator/session/form/extract {"attachmentId":"${uuid(8)}","documentType":"NATIONAL_ID"}`,
    );

    await click('Fermer');
    answers['/v1/operator/session/form/extract'] = {
      form: formIn({ ...form, revision: 5 }),
      simulated: false,
      results: [],
    };
    await click('Lire');
    await click('Lire la pièce');
    expect(await screen.findByText(/Rien n’a été reconnu/)).toBeTruthy();
    expect(screen.queryByText('Lecture de démonstration')).toBeNull();
  });

  it('active la saisie vocale', async () => {
    during('DATA_COLLECTION');
    await click('Activer');
    await expectCalls('PUT /v1/operator/session/form/voice {"enabled":true}');
  });

  it('imprime le récépissé, et suit l’impression', async () => {
    answers['/v1/operator/session/documents'] = [];
    answers['/v1/operator/session/commands'] = [
      command('print', 'COMPLETED', { document: 'receipt', copies: 1 }),
    ];
    during('DOCUMENT_DELIVERY', { case: { ...base, status: 'SUBMITTED', submittedAt: NOW } });
    expect(await screen.findByText('Imprimé')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Exemplaires'), { target: { value: '2' } });
    await enabled('Imprimer le récépissé');
    await expectCalls(
      `POST /v1/operator/session/commands {"peripheralId":"${uuid(7)}","request":{"operation":"print","parameters":{"document":"receipt","copies":2}}}`,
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
