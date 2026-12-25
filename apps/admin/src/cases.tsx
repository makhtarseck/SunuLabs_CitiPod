import { caseListSchema, type CaseStatus, type CaseSummary, catalogSchema } from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Notice,
  SelectField,
  TextField,
  useInterval,
  useResource,
} from '@citipod/ui';
import { CASE_STATES } from '@citipod/ui/form';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { CasePanel } from './case.js';
import { CASE_TONES, dateTime, TRANSMISSIONS } from './labels.js';

const PAGE_SIZE = 20;
/** Aucun signal n'annonce un nouveau dossier. */
const REFRESH_MS = 30_000;

const status = (...values: CaseStatus[]) => ({ status: values.join(',') });
/** Le travail à faire se lit du plus ancien au plus récent, le reste à l'inverse. */
const FILTERS = {
  todo: {
    label: 'À traiter',
    query: status('AWAITING_VALIDATION', 'SUBMITTED', 'IN_PROGRESS', 'APPROVED'),
  },
  failed: { label: 'Envois en échec', query: { transmission: 'FAILED' } },
  available: {
    label: 'Documents disponibles',
    query: { ...status('DOCUMENT_AVAILABLE'), order: 'desc' },
  },
  rejected: { label: 'Refusés', query: { ...status('REJECTED'), order: 'desc' } },
  closed: { label: 'Clos', query: { ...status('CLOSED'), order: 'desc' } },
  all: { label: 'Tous', query: { order: 'desc' } },
} as const satisfies Record<string, { label: string; query: Record<string, string> }>;
type FilterName = keyof typeof FILTERS;
const FILTER_NAMES = Object.keys(FILTERS) as FilterName[];

const loadServices = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/catalog/services', catalogSchema, signal);

/** Dossiers déposés : la liste, et le dossier ouvert à côté. */
export function Cases() {
  const { id } = useParams();
  // Les filtres sont dans l'adresse : ils survivent à une actualisation et au bouton « Précédent ».
  const [params, setParams] = useSearchParams();
  const asked = params.get('vue') as FilterName;
  const filter = FILTER_NAMES.includes(asked) ? asked : 'todo';
  const serviceId = params.get('service') ?? '';
  const reference = params.get('numero') ?? '';
  const services = useResource(loadServices);

  const query = new URLSearchParams({
    limit: String(PAGE_SIZE),
    // Un numéro désigne un seul dossier : il se cherche partout.
    ...(reference ? { reference } : FILTERS[filter].query),
    ...(!reference && serviceId && { serviceId }),
  }).toString();
  const change = (values: Record<string, string>) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      for (const [name, value] of Object.entries(values)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      return next;
    });

  // Une décision change la liste sans attendre la prochaine relecture.
  const [version, setVersion] = useState(0);
  return (
    <main className="cp-main cases" data-open={id !== undefined}>
      <h1>Dossiers</h1>
      <div className="cases__list">
        <Card>
          <div className="cases__filters">
            <Search
              key={reference}
              reference={reference}
              onSearch={(numero) => change({ numero })}
            />
            <SelectField
              label="Service"
              value={serviceId}
              disabled={reference !== ''}
              onChange={(event) => change({ service: event.target.value })}
            >
              <option value="">Tous</option>
              {services.data?.map(({ id: value, name }) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="cases__tabs" role="group" aria-label="Afficher">
            {FILTER_NAMES.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={!reference && name === filter}
                onClick={() => change({ vue: name === 'todo' ? '' : name, numero: '' })}
              >
                {FILTERS[name].label}
              </button>
            ))}
          </div>
        </Card>
        <CaseList key={query} query={query} version={version} openId={id} />
      </div>
      {id && <CasePanel key={id} id={id} onChange={() => setVersion((value) => value + 1)} />}
    </main>
  );
}

function Search({
  reference,
  onSearch,
}: {
  reference: string;
  onSearch: (reference: string) => void;
}) {
  const [text, setText] = useState(reference);
  return (
    <form
      className="cases__search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch(text.trim());
      }}
    >
      <TextField
        label="Numéro de dossier"
        placeholder="CP-XXXX-XXXX-XXXX"
        autoComplete="off"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit">Chercher</Button>
      {reference && (
        <Button variant="secondary" onClick={() => onSearch('')}>
          Effacer
        </Button>
      )}
    </form>
  );
}

function CaseList({
  query,
  version,
  openId,
}: {
  query: string;
  version: number;
  openId: string | undefined;
}) {
  /** Début de chaque page déjà vue ; la première n'en a pas. */
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const load = useCallback(
    (api: ApiClient, signal: AbortSignal) =>
      api.get(`/v1/cases?${query}${cursor ? `&cursor=${cursor}` : ''}`, caseListSchema, signal),
    [query, cursor],
  );
  const { data, error, loading, reload } = useResource(load);
  useInterval(reload, REFRESH_MS);
  useEffect(() => {
    if (version > 0) reload();
  }, [version, reload]);

  if (error && !data)
    return (
      <Notice status="error" title={error.message}>
        <Button variant="secondary" onClick={reload}>
          Réessayer
        </Button>
      </Notice>
    );
  if (!data) return <p role="status">Chargement des dossiers…</p>;
  return (
    <Card>
      {error && <Notice status="warning" title="Liste non actualisée : nouvel essai en cours" />}
      {data.items.length === 0 ? (
        <p>Aucun dossier ici.</p>
      ) : (
        <div className="cp-table" aria-busy={loading}>
          <table>
            <thead>
              <tr>
                <th scope="col">Dossier</th>
                <th scope="col">Service</th>
                <th scope="col">Déposé le</th>
                <th scope="col">Statut</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <Row key={item.id} item={item} open={item.id === openId} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(cursor || data.nextCursor) && (
        <div className="cases__actions">
          <Button
            variant="secondary"
            icon="chevron_left"
            disabled={!cursor}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Précédents
          </Button>
          <Button
            variant="secondary"
            iconEnd="chevron_right"
            disabled={!data.nextCursor}
            onClick={() => data.nextCursor && setCursors([...cursors, data.nextCursor])}
          >
            Suivants
          </Button>
        </div>
      )}
    </Card>
  );
}

function Row({ item, open }: { item: CaseSummary; open: boolean }) {
  const [params] = useSearchParams();
  const { transmission } = item;
  return (
    <tr data-open={open}>
      <th scope="row">
        <Link
          className="cp-reference"
          to={{ pathname: `/dossiers/${item.id}`, search: params.toString() }}
          {...(open && { 'aria-current': 'true' })}
        >
          {item.reference}
        </Link>
      </th>
      <td>{item.service.name.fr}</td>
      <td>{dateTime(item.submittedAt)}</td>
      <td>
        <Chip status={CASE_TONES[item.status]}>{CASE_STATES[item.status]}</Chip>
        {transmission && transmission.status !== 'DONE' && (
          <span className="cases__note" data-failed={transmission.status === 'FAILED'}>
            {TRANSMISSIONS[transmission.status]}
          </span>
        )}
      </td>
    </tr>
  );
}
