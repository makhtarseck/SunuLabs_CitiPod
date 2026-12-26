import { formDefinitionSchema, type Role } from '@citipod/shared';
import { AuthContext } from '@citipod/ui/auth';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app.js';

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
const NOW = '2026-12-25T10:00:00.000Z';
const [ADMIN, OTHER, SERVICE, CENTER, TERMINAL, USER, SELF, FORM, GRANT, QUEUE] = Array.from(
  { length: 10 },
  (_, n) => uuid(n),
) as [string, string, string, string, string, string, string, string, string, string];

const administration = {
  id: ADMIN,
  code: 'ETAT-CIVIL',
  name: 'État civil',
  isActive: true,
  connector: null,
};
const service = {
  id: SERVICE,
  administrationId: ADMIN,
  code: 'extrait-naissance',
  category: 'etat-civil',
  name: { fr: 'Extrait de naissance' },
  description: null,
  routingMode: 'DEDICATED',
  requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true }],
  feeAmount: 200,
  validationRequired: false,
  isActive: true,
};
const terminal = {
  id: TERMINAL,
  code: 'BARGNY-01',
  centerId: CENTER,
  isActive: true,
  status: 'ONLINE',
  lastSeenAt: NOW,
  agentSeenAt: NOW,
  agentVersion: '1.0.0',
  peripherals: [],
};
const user = {
  id: USER,
  displayName: 'Mariama Démo',
  administrationId: ADMIN,
  languages: ['fr'],
  isActive: true,
  username: 'mariama',
  email: 'mariama@example.test',
  roles: ['operator'],
};
const definition = formDefinitionSchema.parse({
  sections: [
    {
      key: 'main',
      title: { fr: 'Demandeur' },
      fields: [{ key: 'lastName', type: 'text', label: { fr: 'Nom' }, required: true }],
    },
  ],
});
const version = (number: number, status: string) => ({
  version: number,
  status,
  publishedAt: status === 'DRAFT' ? null : NOW,
  updatedAt: NOW,
});
const page = (...items: unknown[]) => ({ items, nextCursor: null });

let answers: Record<string, unknown>;
let calls: { request: string; body: unknown }[];

function renderAs(role: Role, path: string) {
  window.history.replaceState(null, '', path);
  render(
    <AuthContext
      value={{ username: 'test', roles: [role], getToken: async () => 'jeton', logout: () => {} }}
    >
      <App config={config} />
    </AuthContext>,
  );
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const click = async (name: string | RegExp) => fireEvent.click(await button(name));
const disabled = async (name: string) => ((await button(name)) as HTMLButtonElement).disabled;
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const dialog = async () => within(await screen.findByRole('dialog'));
/** Texte français d'un groupe en trois langues. */
const french = (group: string | RegExp) =>
  within(screen.getByRole('group', { name: group })).getByLabelText(/Français/);

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(NOW));
  calls = [];
  answers = {
    '/v1/access/me': { userId: SELF, administrationId: null },
    '/v1/administrations': page(administration),
    '/v1/services': page(service),
    '/v1/centers': page({ id: CENTER, code: 'BARGNY', name: 'Centre de Bargny', city: 'Bargny' }),
    '/v1/terminals': page(terminal),
    '/v1/staff': page(user),
    [`/v1/staff/${USER}`]: user,
    '/v1/access/authorizations': [{ id: GRANT, userId: USER, serviceId: SERVICE, expiresAt: null }],
    '/v1/forms': page(),
    [`/v1/forms/${FORM}`]: {
      id: FORM,
      serviceId: SERVICE,
      code: 'demande',
      name: { fr: 'Demande d’extrait' },
      versions: [version(1, 'PUBLISHED')],
    },
    [`/v1/forms/${FORM}/versions/1`]: { ...version(1, 'PUBLISHED'), definition },
    [`PUT /v1/forms/${FORM}/draft`]: version(2, 'DRAFT'),
    [`POST /v1/forms/${FORM}/publish`]: version(2, 'PUBLISHED'),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname, search } = new URL(input);
      const request = `${init?.method ? `${init.method} ` : ''}${pathname}`;
      if (init?.method)
        calls.push({ request, body: init.body ? JSON.parse(init.body as string) : null });
      const answer = answers[request + search] ?? answers[request] ?? {};
      return answer instanceof Response ? answer.clone() : new Response(JSON.stringify(answer));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('menu', () => {
  const links = () =>
    within(screen.getByRole('navigation'))
      .getAllByRole('link')
      .map((link) => link.textContent?.trim());

  it('ne propose à chaque rôle que ce que l’API lui ouvre', () => {
    renderAs('super_admin', '/');
    expect(links()).not.toContain('Dossiers');
    expect(links()).toContain('Administrations');
    cleanup();
    renderAs('agency_admin', '/');
    expect(links()).toEqual([
      'Dossiers',
      'Supervision',
      'Centres et bornes',
      'Comptes',
      'Services',
      'Formulaires',
      'Files d’attente',
      'État du service',
    ]);
    cleanup();
    renderAs('supervisor', '/');
    expect(links()).toEqual(['Dossiers', 'Supervision', 'Files d’attente', 'État du service']);
    cleanup();
    renderAs('technician', '/');
    expect(links()).toEqual(['Supervision', 'Centres et bornes', 'État du service']);
  });

  it.each([
    ['technician', '/services'],
    ['supervisor', '/comptes'],
    ['agency_admin', '/administrations'],
    ['supervisor', `/formulaires/${FORM}`],
  ] as const)('refuse %s sur %s, sans appeler l’API', (role, path) => {
    renderAs(role, path);
    expect(screen.getByTestId('access-denied')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('services', () => {
  it('lit toutes les pages de la liste', async () => {
    answers['/v1/services?limit=100'] = { items: [service], nextCursor: SERVICE };
    answers[`/v1/services?limit=100&cursor=${SERVICE}`] = page({
      ...service,
      id: OTHER,
      name: { fr: 'Acte de mariage' },
    });
    renderAs('super_admin', '/services');
    expect(await screen.findByRole('link', { name: 'Acte de mariage' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Extrait de naissance' })).toBeTruthy();
  });

  it('n’envoie que ce qui change', async () => {
    answers[`PATCH /v1/services/${SERVICE}`] = { ...service, feeAmount: 500 };
    renderAs('agency_admin', `/services/${SERVICE}`);
    expect(await disabled('Enregistrer')).toBe(true);
    type(/Frais administratifs/, '500');
    await click('Enregistrer');
    await waitFor(() =>
      expect(calls).toEqual([
        { request: `PATCH /v1/services/${SERVICE}`, body: { feeAmount: 500 } },
      ]),
    );
    await waitFor(async () => expect(await disabled('Enregistrer')).toBe(true));
  });

  it('crée un service masqué, avec des codes tirés des noms', async () => {
    answers['POST /v1/services'] = { id: OTHER };
    renderAs('agency_admin', '/services/nouveau');
    await button('Créer le service');
    fireEvent.change(french(/Nom du service/), { target: { value: 'Acte de décès' } });
    await click('Ajouter un justificatif');
    fireEvent.change(french(/Justificatif 1/), { target: { value: 'Certificat médical' } });
    await click('Créer le service');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({
      administrationId: ADMIN,
      code: 'acte-de-deces',
      name: { fr: 'Acte de décès' },
      isActive: false,
      requiredDocuments: [
        { code: 'piece-certificat-medical', label: { fr: 'Certificat médical' }, mandatory: true },
      ],
    });
    await waitFor(() => expect(window.location.pathname).toBe(`/services/${OTHER}`));
  });

  it('prévient quand un service proposé n’a aucun formulaire en service', async () => {
    renderAs('agency_admin', `/services/${SERVICE}`);
    expect(await screen.findByText('Aucun formulaire en service')).toBeTruthy();
  });

  it('demande avant de perdre une saisie', async () => {
    renderAs('agency_admin', `/services/${SERVICE}`);
    await button('Enregistrer');
    type(/Frais administratifs/, '500');
    fireEvent.click(screen.getByRole('link', { name: 'Files d’attente' }));
    await click('Continuer la saisie');
    expect(window.location.pathname).toBe(`/services/${SERVICE}`);
    fireEvent.click(screen.getByRole('link', { name: 'Files d’attente' }));
    await click('Quitter sans enregistrer');
    await waitFor(() => expect(window.location.pathname).toBe('/files'));
  });
});

describe('centres et bornes', () => {
  const credentials = { clientId: 'terminal-bargny-02', clientSecret: 'secret-unique' };

  it('enregistre une borne et montre son secret une seule fois', async () => {
    answers['POST /v1/terminals'] = { ...terminal, id: OTHER, code: 'BARGNY-02', credentials };
    renderAs('super_admin', '/bornes');
    await waitFor(async () => expect(await disabled('Enregistrer une borne')).toBe(false));
    await click('Enregistrer une borne');
    type(/Code de la borne/, 'bargny-02');
    await click('Enregistrer la borne');
    expect(await screen.findByText('secret-unique')).toBeTruthy();
    expect(calls).toEqual([
      { request: 'POST /v1/terminals', body: { code: 'BARGNY-02', centerId: CENTER } },
    ]);
    // Échap ne doit pas faire perdre le secret.
    fireEvent(await screen.findByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.getByText('secret-unique')).toBeTruthy();
    await click('C’est noté');
    expect(screen.queryByText('secret-unique')).toBeNull();
  });

  it('demande confirmation avant de désactiver', async () => {
    renderAs('super_admin', `/bornes/${TERMINAL}`);
    await click('Désactiver');
    expect(calls).toEqual([]);
    fireEvent.click((await dialog()).getByRole('button', { name: 'Désactiver' }));
    await waitFor(() =>
      expect(calls).toEqual([
        { request: `PUT /v1/terminals/${TERMINAL}/activation`, body: { isActive: false } },
      ]),
    );
  });

  it('laisse au technicien la maintenance, sans le secret ni l’activation', async () => {
    renderAs('technician', `/bornes/${TERMINAL}`);
    expect(await button('Mettre en maintenance')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /secret|Désactiver|Nouveau centre/ })).toBeNull();
  });

  it('montre seulement l’état à un administrateur d’agence', async () => {
    renderAs('agency_admin', `/bornes/${TERMINAL}`);
    expect(await screen.findByText('Version 1.0.0')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /maintenance|Ajouter|secret/ })).toBeNull();
  });
});

describe('comptes', () => {
  it('crée un compte et montre le mot de passe provisoire une seule fois', async () => {
    answers['POST /v1/staff'] = {
      id: OTHER,
      username: 'aida.ba',
      temporaryPassword: 'provisoire',
    };
    renderAs('agency_admin', '/comptes');
    await click('Créer un compte');
    // Un administrateur d'agence ne crée ni un pair, ni plus puissant que lui.
    expect(screen.queryByLabelText('Administrateur d’agence')).toBeNull();
    expect(screen.queryByLabelText('Administration')).toBeNull();
    type(/^Prénom/, 'Aïda');
    type(/^Nom/, 'Ba');
    type(/Adresse e-mail/, 'aida@example.test');
    await click('Créer le compte');
    expect(await screen.findByText('provisoire')).toBeTruthy();
    expect(calls[0]?.body).toEqual({
      username: 'aida.ba',
      email: 'aida@example.test',
      firstName: 'Aïda',
      lastName: 'Ba',
      roles: ['operator'],
      languages: ['fr'],
      administrationId: null,
    });
  });

  it('exige une administration pour un administrateur d’agence', async () => {
    renderAs('super_admin', '/comptes');
    await click('Créer un compte');
    fireEvent.click(screen.getByLabelText('Administrateur d’agence'));
    expect(screen.getByText(/doit être rattaché/)).toBeTruthy();
  });

  it('retire une habilitation et suspend le compte', async () => {
    renderAs('super_admin', `/comptes/${USER}`);
    await click('Retirer l’habilitation Extrait de naissance');
    await waitFor(() =>
      expect(calls[0]?.request).toBe(`DELETE /v1/access/authorizations/${GRANT}`),
    );
    await click('Suspendre');
    fireEvent.click((await dialog()).getByRole('button', { name: 'Suspendre' }));
    await waitFor(() =>
      expect(calls[1]).toEqual({ request: `PATCH /v1/staff/${USER}`, body: { isActive: false } }),
    );
  });

  it('signale une habilitation sans effet', async () => {
    answers[`/v1/staff/${USER}`] = { ...user, administrationId: null };
    renderAs('super_admin', `/comptes/${USER}`);
    expect(await screen.findByText(/Sans effet/)).toBeTruthy();
  });

  it('ne laisse pas changer ses propres droits', async () => {
    answers['/v1/access/me'] = { userId: USER, administrationId: null };
    renderAs('super_admin', `/comptes/${USER}`);
    expect(await screen.findByText('C’est votre compte')).toBeTruthy();
    expect((screen.getByLabelText('Opérateur') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Suspendre|Nouveau mot de passe/ })).toBeNull();
  });

  it('consulte sans le modifier un compte plus puissant', async () => {
    answers[`/v1/staff/${USER}`] = { ...user, roles: ['agency_admin'] };
    renderAs('agency_admin', `/comptes/${USER}`);
    expect(await screen.findByText('Compte géré par la plateforme')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enregistrer|Suspendre/ })).toBeNull();
  });
});

describe('files d’attente', () => {
  const queue = {
    id: QUEUE,
    administrationId: ADMIN,
    serviceId: SERVICE,
    isOpen: true,
    serviceName: { fr: 'Extrait de naissance' },
    routingMode: 'DEDICATED',
    waiting: 2,
    oldestQueuedAt: NOW,
    operatorsOnDuty: 3,
    operatorsFree: 1,
  };

  it('ferme une file après confirmation', async () => {
    answers['/v1/queues'] = [queue];
    renderAs('super_admin', '/files');
    await click('Fermer la file Extrait de naissance');
    fireEvent.click((await dialog()).getByRole('button', { name: 'Fermer la file' }));
    await waitFor(() =>
      expect(calls).toEqual([{ request: `PATCH /v1/queues/${QUEUE}`, body: { isOpen: false } }]),
    );
  });

  it('un superviseur ne ferme que les files de son administration', async () => {
    answers['/v1/access/me'] = { userId: SELF, administrationId: ADMIN };
    const foreign = { fr: 'Casier judiciaire' };
    answers['/v1/queues'] = [
      queue,
      { ...queue, id: OTHER, administrationId: OTHER, serviceName: foreign },
    ];
    renderAs('supervisor', '/files');
    expect(await button('Fermer la file Extrait de naissance')).toBeTruthy();
    expect(screen.getByText('Casier judiciaire')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Casier judiciaire/ })).toBeNull();
  });
});

it('modifie une administration', async () => {
  renderAs('super_admin', '/administrations');
  await click('Modifier État civil');
  type('Système connecté', 'simulation');
  await click('Enregistrer');
  await waitFor(() =>
    expect(calls).toEqual([
      { request: `PATCH /v1/administrations/${ADMIN}`, body: { connector: 'simulation' } },
    ]),
  );
});

describe('éditeur de formulaire', () => {
  const open = async () => {
    renderAs('agency_admin', `/formulaires/${FORM}`);
    await screen.findByText('Version 1 en service');
  };

  it('ajoute un champ, enregistre le brouillon puis publie', async () => {
    await open();
    expect(await disabled('Publier')).toBe(true);
    await click('Date');
    expect(await disabled('Enregistrer le brouillon')).toBe(true);
    fireEvent.change(french(/Libellé/), { target: { value: 'Date de naissance' } });
    fireEvent.click(screen.getByLabelText('Refuser une date future'));
    await click('Enregistrer le brouillon');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.request).toBe(`PUT /v1/forms/${FORM}/draft`);
    const sent = calls[0]?.body as { definition: typeof definition };
    expect(sent.definition.sections[0]?.fields[1]).toEqual({
      key: 'dateDeNaissance',
      type: 'date',
      label: { fr: 'Date de naissance' },
      required: false,
      rules: { notFuture: true },
    });

    answers[`/v1/forms/${FORM}`] = {
      ...(answers[`/v1/forms/${FORM}`] as object),
      versions: [version(2, 'DRAFT'), version(1, 'PUBLISHED')],
    };
    await waitFor(async () => expect(await disabled('Publier')).toBe(false));
    await click('Publier');
    fireEvent.click((await dialog()).getByRole('button', { name: 'Publier' }));
    await waitFor(() => expect(calls.at(-1)?.request).toBe(`POST /v1/forms/${FORM}/publish`));
  });

  it('refuse d’écraser le travail d’un collègue', async () => {
    await open();
    await click(/^Nom\s*Texte/);
    fireEvent.click(screen.getByLabelText('Champ obligatoire'));
    answers[`/v1/forms/${FORM}`] = {
      ...(answers[`/v1/forms/${FORM}`] as object),
      versions: [version(2, 'DRAFT'), version(1, 'PUBLISHED')],
    };
    await click('Enregistrer le brouillon');
    expect(await screen.findByText(/a changé entre-temps/)).toBeTruthy();
    expect(calls).toEqual([]);
    expect((screen.getByLabelText('Champ obligatoire') as HTMLInputElement).checked).toBe(false);
  });

  it('conduit au champ à corriger', async () => {
    await open();
    await click('Nombre');
    await click(/^Demandeur/);
    await click('Champ champ');
    expect(screen.getByText('Propriétés du champ')).toBeTruthy();
  });

  it('essaie le formulaire dans une autre langue, sans rien envoyer', async () => {
    await open();
    await click('Aperçu');
    const preview = await dialog();
    fireEvent.change(preview.getByLabelText('Langue du citoyen'), { target: { value: 'wo' } });
    fireEvent.change(preview.getByLabelText(/^Nom/), { target: { value: 'Ndiaye' } });
    expect((preview.getByLabelText(/^Nom/) as HTMLInputElement).value).toBe('Ndiaye');
    expect(calls).toEqual([]);
  });
});
