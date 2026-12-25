import {
  type CaseDetail,
  type CaseSummary,
  formDefinitionSchema,
  MAX_ATTACHMENT_BYTES,
  type Role,
} from '@citipod/shared';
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
const uuid = (n: number) => `1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4be${n}`;
const NOW = '2026-12-25T10:00:00.000Z';
const ID = uuid(1);

const summary = (extra: Partial<CaseSummary> = {}): CaseSummary => ({
  id: ID,
  reference: 'CP-AAAA-BBBB-CCCC',
  status: 'SUBMITTED',
  statusNote: null,
  externalReference: null,
  submittedAt: NOW,
  service: { id: uuid(4), name: { fr: 'Extrait de naissance' } },
  transmission: null,
  ...extra,
});
const detail = (extra: Partial<CaseDetail> = {}): CaseDetail => ({
  ...summary(),
  form: {
    name: { fr: 'Demande d’extrait' },
    definition: formDefinitionSchema.parse({
      sections: [
        {
          key: 'main',
          title: { fr: 'Demandeur' },
          fields: [{ key: 'name', type: 'text', label: { fr: 'Nom' }, required: true }],
        },
      ],
    }),
    values: { name: { value: 'Ndiaye' } },
  },
  requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' } }],
  attachments: [
    {
      id: uuid(5),
      kind: 'SUPPORTING',
      code: 'cni',
      contentType: 'application/pdf',
      sizeBytes: 10,
      createdAt: NOW,
    },
  ],
  history: [
    { action: 'case.viewed', metadata: {}, at: NOW, by: 'Fatou Démo' },
    { action: 'case.status_changed', metadata: { to: 'SUBMITTED' }, at: NOW, by: null },
  ],
  ...extra,
});

let calls: string[];
let lists: string[];
let found: CaseDetail;
let nextCursor: string | null;
let refusal: Response | null;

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
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const click = async (name: string | RegExp) => fireEvent.click(await button(name));
const inDialog = async (name: string) =>
  within(await screen.findByRole('dialog')).getByRole('button', { name });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  calls = [];
  lists = [];
  found = detail();
  nextCursor = null;
  refusal = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname, search } = new URL(input);
      const json = (body: unknown) => new Response(JSON.stringify(body));
      if (init?.method) {
        const body = init.body instanceof Blob ? '[fichier]' : (init.body ?? '');
        calls.push(`${init.method} ${pathname} ${body as string}`.trim());
        return refusal ?? json({});
      }
      if (pathname === '/health/ready')
        return json({ status: 'ok', checks: { postgres: 'up', redis: 'up', s3: 'up' } });
      if (pathname === '/v1/catalog/services') return json([]);
      if (pathname === `/v1/cases/${ID}`) return json(found);
      if (pathname === '/v1/cases') {
        lists.push(decodeURIComponent(search));
        return json({ items: [summary()], nextCursor });
      }
      return json({});
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('accès', () => {
  it("refuse l'application à un autre rôle, sans appeler l'API", () => {
    renderAs('operator');
    expect(screen.getByTestId('access-denied')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['super_admin', 'technician'] as const)('ferme les dossiers au rôle %s', async (role) => {
    renderAs(role, `/dossiers/${ID}`);
    expect(screen.getByTestId('access-denied')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Dossiers' })).toBeNull();
    expect(lists).toEqual([]);
  });

  it("montre l'état du service à qui ne traite pas de dossier", async () => {
    renderAs('technician');
    expect(await screen.findByText("L'API répond")).toBeTruthy();
    expect(await screen.findByText("Rôle confirmé par l'API")).toBeTruthy();
  });
});

describe('liste des dossiers', () => {
  it('commence par ce qui reste à traiter, du plus ancien au plus récent', async () => {
    renderAs('supervisor');
    expect(await screen.findByText('CP-AAAA-BBBB-CCCC')).toBeTruthy();
    expect(lists[0]).toBe('?limit=20&status=AWAITING_VALIDATION,SUBMITTED,IN_PROGRESS,APPROVED');
    await click('Envois en échec');
    await waitFor(() => expect(lists.at(-1)).toBe('?limit=20&transmission=FAILED'));
    expect(window.location.search).toBe('?vue=failed');
  });

  it('cherche un numéro dans tous les dossiers, quel que soit le filtre', async () => {
    renderAs('agency_admin', '/dossiers?vue=closed');
    fireEvent.change(await screen.findByLabelText('Numéro de dossier'), {
      target: { value: ' cp-aaaa-bbbb-cccc ' },
    });
    await click('Chercher');
    await waitFor(() => expect(lists.at(-1)).toBe('?limit=20&reference=cp-aaaa-bbbb-cccc'));
  });

  it('avance et recule de page en page', async () => {
    nextCursor = uuid(7);
    renderAs('agency_admin');
    await click('Suivants');
    await waitFor(() => expect(lists.at(-1)).toContain(`&cursor=${uuid(7)}`));
    await waitFor(async () =>
      expect(((await button('Précédents')) as HTMLButtonElement).disabled).toBe(false),
    );
    await click('Précédents');
    await waitFor(() => expect(lists.at(-1)).not.toContain('cursor'));
  });

  it('ouvre un dossier en gardant le filtre, puis le ferme', async () => {
    renderAs('agency_admin', '/dossiers?vue=all');
    fireEvent.click(await screen.findByRole('link', { name: 'CP-AAAA-BBBB-CCCC' }));
    expect(await screen.findByText('Ndiaye')).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe(`/dossiers/${ID}?vue=all`);
    await click('Fermer');
    expect(window.location.pathname + window.location.search).toBe('/dossiers?vue=all');
  });
});

describe('dossier ouvert', () => {
  const open = (extra: Partial<CaseDetail> = {}, role: Role = 'agency_admin') => {
    found = detail(extra);
    renderAs(role, `/dossiers/${ID}`);
    return screen.findByText('Ndiaye');
  };

  it('nomme les pièces et sépare les étapes des consultations', async () => {
    await open();
    expect(screen.getByText('Pièce d’identité')).toBeTruthy();
    expect(screen.getByText('Statut : Déposé')).toBeTruthy();
    expect(screen.getByText('Consultations (1)')).toBeTruthy();
  });

  it('refuse seulement avec un motif', async () => {
    await open();
    await click('Refuser');
    const confirm = (await inDialog('Refuser')) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Motif/), { target: { value: ' Pièce périmée ' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(calls).toEqual([
        `PUT /v1/cases/${ID}/status {"status":"REJECTED","note":"Pièce périmée"}`,
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('accepte, avec la référence de l’administration', async () => {
    await open();
    await click('Accepter');
    fireEvent.change(screen.getByLabelText('Référence interne'), { target: { value: 'EC-42' } });
    const before = lists.length;
    fireEvent.click(await inDialog('Accepter'));
    await waitFor(() =>
      expect(calls).toEqual([
        `PUT /v1/cases/${ID}/status {"status":"APPROVED","externalReference":"EC-42"}`,
      ]),
    );
    // La liste suit la décision sans attendre.
    await waitFor(() => expect(lists.length).toBeGreaterThan(before));
  });

  it('garde le motif saisi si l’envoi échoue', async () => {
    refusal = new Response('{}', { status: 503 });
    await open();
    await click('Refuser');
    fireEvent.change(screen.getByLabelText(/Motif/), { target: { value: 'Pièce périmée' } });
    fireEvent.click(await inDialog('Refuser'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((screen.getByLabelText(/Motif/) as HTMLTextAreaElement).value).toBe('Pièce périmée');
  });

  it('ne propose aucune décision tant que l’administration connectée le suit', async () => {
    await open({ transmission: { status: 'SENT', attempts: 0, errorCode: null } });
    expect(screen.getByText('Suivi automatique')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Accepter|Refuser|Prendre/ })).toBeNull();
  });

  it('relance un envoi en échec, ce qu’un superviseur ne peut pas faire', async () => {
    const transmission = { status: 'FAILED', attempts: 5, errorCode: 'HTTP_500' } as const;
    await open({ transmission });
    await click('Relancer l’envoi');
    await waitFor(() => expect(calls).toEqual([`POST /v1/cases/${ID}/transmission/retry`]));
    cleanup();
    await open({ transmission }, 'supervisor');
    expect(screen.queryByRole('button', { name: 'Relancer l’envoi' })).toBeNull();
  });

  it('ajoute le document délivré, après vérification du fichier', async () => {
    await open({ status: 'APPROVED' });
    const input = screen.getByLabelText('Document délivré, en PDF');
    const choose = (file: File) => fireEvent.change(input, { target: { files: [file] } });
    choose(new File(['x'], 'photo.png', { type: 'image/png' }));
    expect(await screen.findByText('Choisissez un fichier PDF')).toBeTruthy();
    const heavy = new File(['x'], 'lourd.pdf', { type: 'application/pdf' });
    Object.defineProperty(heavy, 'size', { value: MAX_ATTACHMENT_BYTES + 1 });
    choose(heavy);
    expect(await screen.findByText('Ce fichier dépasse 10 Mo')).toBeTruthy();
    choose(new File(['x'], 'acte.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('acte.pdf')).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.click(await inDialog('Ajouter'));
    await waitFor(() =>
      expect(calls).toEqual([`PUT /v1/cases/${ID}/documents/document [fichier]`]),
    );
  });

  it('un dossier clos n’a plus d’action', async () => {
    await open({ status: 'CLOSED' });
    expect(screen.queryByRole('button', { name: /Accepter|Refuser|Clore|Prendre/ })).toBeNull();
    expect(screen.queryByLabelText('Document délivré, en PDF')).toBeNull();
  });
});
