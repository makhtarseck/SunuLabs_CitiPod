import {
  activitySchema,
  ASSISTED_SESSION_STATES,
  type CaseStatus,
  type FleetTerminal,
  fleetSchema,
  hasAnyRole,
  PLATFORM_SERVICES,
  type PlatformService,
  platformHealthSchema,
  type Role,
  type SessionState,
} from '@citipod/shared';
import { type ApiClient, Card, Chip, type Status, useInterval, useResource } from '@citipod/ui';
import { useAuth } from '@citipod/ui/auth';
import { useState } from 'react';
import { Link } from 'react-router';
import { Loaded, Tile } from './common.js';
import { dateTime, PERIPHERAL_STATES, PERIPHERALS } from './labels.js';
import { Statistics } from './statistics.js';

const REFRESH_MS = 15_000;

/** Rôles admis par l'API, pour chaque moitié de la page. */
const TECHNICAL_ROLES = ['super_admin', 'technician'] as const satisfies readonly Role[];
const ACTIVITY_ROLES = [
  'super_admin',
  'agency_admin',
  'supervisor',
] as const satisfies readonly Role[];
export const SUPERVISION_ROLES: readonly Role[] = [
  ...new Set<Role>([...TECHNICAL_ROLES, ...ACTIVITY_ROLES]),
];

/** Ce qui se passe et ce qui ne va pas. Des nombres et des états, jamais un citoyen. */
export function Supervision() {
  const { roles } = useAuth();
  const technical = hasAnyRole(roles, TECHNICAL_ROLES);
  const active = hasAnyRole(roles, ACTIVITY_ROLES);
  return (
    <main className="cp-main desk">
      <h1>Supervision</h1>
      {active && <Activity />}
      {technical && <Fleet />}
      {technical && <Platform />}
      {active && <Statistics />}
    </main>
  );
}

// --- Activité ---------------------------------------------------------------

const loadActivity = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/monitoring/activity', activitySchema, signal);

function Activity() {
  const activity = useResource(loadActivity);
  useInterval(activity.reload, REFRESH_MS);
  return (
    <Card title="En ce moment">
      <Loaded resource={activity} loading="Chargement de l’activité…">
        {({ sessions, cases, transmissions }) => {
          const inStates = (states: readonly SessionState[]) =>
            sum(sessions.filter(({ state }) => states.includes(state)));
          const withStatus = (status: CaseStatus) =>
            sum(cases.filter((item) => item.status === status));
          const pending = transmissions.filter(({ status }) => status === 'PENDING');
          const retrying = pending.reduce((total, item) => total + item.retrying, 0);
          return (
            <dl className="tiles">
              <Tile label="Citoyens en attente">{inStates(['QUEUED'])}</Tile>
              <Tile label="Avec un opérateur">{inStates(ASSISTED_SESSION_STATES)}</Tile>
              <Tile
                label="Dossiers déposés"
                note={`et ${withStatus('IN_PROGRESS')} en cours de traitement`}
              >
                {withStatus('SUBMITTED')}
              </Tile>
              <Tile
                label="Envois en échec"
                {...(retrying > 0 && { note: `et ${retrying} en nouvelle tentative` })}
              >
                {sum(transmissions.filter(({ status }) => status === 'FAILED'))}
              </Tile>
            </dl>
          );
        }}
      </Loaded>
    </Card>
  );
}

const sum = (items: readonly { count: number }[]) =>
  items.reduce((total, item) => total + item.count, 0);

// --- Bornes -----------------------------------------------------------------

const FILTERS = {
  all: { label: 'Toutes', keep: () => true },
  issues: { label: 'En difficulté', keep: (item: FleetTerminal) => item.issues.length > 0 },
  maintenance: {
    label: 'En maintenance',
    keep: (item: FleetTerminal) => item.status === 'MAINTENANCE',
  },
} as const;
type Filter = keyof typeof FILTERS;

const loadFleet = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/monitoring/terminals', fleetSchema, signal);

function Fleet() {
  const fleet = useResource(loadFleet);
  useInterval(fleet.reload, REFRESH_MS);
  const [filter, setFilter] = useState<Filter>('all');
  return (
    <Card title="Bornes en service">
      <Loaded resource={fleet} loading="Chargement des bornes…">
        {({ total, online, withIssues, inMaintenance, items }) => {
          const kept = items.filter(FILTERS[filter].keep);
          return (
            <>
              <dl className="tiles">
                <Tile label="En ligne">
                  {online} sur {total}
                </Tile>
                <Tile label="En difficulté">{withIssues}</Tile>
                <Tile label="En maintenance">{inMaintenance}</Tile>
              </dl>
              <div className="desk__tabs" role="group" aria-label="Afficher">
                {(Object.keys(FILTERS) as Filter[]).map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={name === filter}
                    onClick={() => setFilter(name)}
                  >
                    {FILTERS[name].label}
                  </button>
                ))}
              </div>
              {kept.length === 0 ? <p>Aucune borne dans ce cas.</p> : <FleetTable items={kept} />}
            </>
          );
        }}
      </Loaded>
    </Card>
  );
}

function stateOf({ status, issues, lastSeenAt }: FleetTerminal): { label: string; tone: Status } {
  if (status === 'MAINTENANCE') return { label: 'En maintenance', tone: 'warning' };
  if (!issues.includes('OFFLINE')) return { label: 'En ligne', tone: 'success' };
  return lastSeenAt
    ? { label: 'Hors ligne', tone: 'error' }
    : { label: 'Jamais connectée', tone: 'neutral' };
}

/** Ce qu'il faut réparer, en clair. */
function problemsOf({ issues, lastSeenAt, peripherals }: FleetTerminal): string[] {
  return issues.flatMap((issue) => {
    if (issue === 'OFFLINE')
      return lastSeenAt ? `Vue pour la dernière fois : ${dateTime(lastSeenAt)}` : [];
    if (issue === 'AGENT_OFFLINE') return 'Agent des périphériques sans réponse';
    return peripherals
      .filter(({ status }) => status === 'UNAVAILABLE' || status === 'ERROR')
      .map(
        ({ type, status }) =>
          `${PERIPHERALS[type]} : ${PERIPHERAL_STATES[status].label.toLowerCase()}`,
      );
  });
}

function FleetTable({ items }: { items: readonly FleetTerminal[] }) {
  return (
    <div className="cp-table">
      <table>
        <thead>
          <tr>
            <th scope="col">Borne</th>
            <th scope="col">Centre</th>
            <th scope="col">État</th>
            <th scope="col">À vérifier</th>
            <th scope="col">Session</th>
            <th scope="col">Commandes en échec (24 h)</th>
            <th scope="col">Agent</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const { label, tone } = stateOf(item);
            const problems = problemsOf(item);
            return (
              <tr key={item.id}>
                <th scope="row">
                  <Link className="cp-reference" to={`/bornes/${item.id}`}>
                    {item.code}
                  </Link>
                </th>
                <td>
                  {item.center.name}
                  {item.center.city && <span className="desk__note">{item.center.city}</span>}
                </td>
                <td>
                  <Chip status={tone}>{label}</Chip>
                </td>
                <td>
                  {problems.length === 0
                    ? 'Rien'
                    : problems.map((problem) => <div key={problem}>{problem}</div>)}
                </td>
                <td>{item.inUse ? 'En cours' : 'Aucune'}</td>
                <td>{item.failedCommands24h}</td>
                <td>{item.agentVersion ?? 'Pas encore vu'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// --- Services de la plateforme ----------------------------------------------

const SERVICES: Record<PlatformService, string> = {
  postgres: 'Base de données',
  redis: 'Temps réel et files',
  storage: 'Stockage des pièces',
  worker: 'Tâches de fond',
  keycloak: 'Comptes et connexion',
  video: 'Appels vidéo',
  ocr: 'Lecture des pièces',
  voice: 'Voix',
};

const loadPlatform = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/monitoring/services', platformHealthSchema, signal);

function Platform() {
  const platform = useResource(loadPlatform);
  useInterval(platform.reload, REFRESH_MS);
  return (
    <Card title="Services de la plateforme">
      <Loaded resource={platform} loading="Vérification des services…">
        {(services) => (
          <ul className="supervision__services">
            {PLATFORM_SERVICES.map((name) => {
              const { up, responseMs } = services[name];
              return (
                <li key={name}>
                  <span>
                    {SERVICES[name]}
                    {up && <span className="desk__note">Réponse en {responseMs} ms</span>}
                  </span>
                  <Chip status={up ? 'success' : 'error'}>{up ? 'Disponible' : 'En panne'}</Chip>
                </li>
              );
            })}
          </ul>
        )}
      </Loaded>
    </Card>
  );
}
