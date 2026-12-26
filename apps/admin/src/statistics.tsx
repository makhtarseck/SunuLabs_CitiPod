import {
  queuesSchema,
  STATISTICS_MAX_DAYS,
  type StatisticsView,
  statisticsViewSchema,
} from '@citipod/shared';
import {
  type ApiClient,
  Card,
  Notice,
  SelectField,
  TextField,
  useInterval,
  useResource,
} from '@citipod/ui';
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useState,
} from 'react';
import { byName, Loaded, Tile } from './common.js';
import { STATES } from './labels.js';

const REFRESH_MS = 60_000;
const DAY_MS = 24 * 3_600_000;
/** Au-delà, une colonne par jour serait trop fine : on regroupe par semaine. */
const MAX_COLUMNS = 62;

const PERIODS = {
  7: '7 derniers jours',
  30: '30 derniers jours',
  90: '90 derniers jours',
} as const;
const CUSTOM = 'autre';

/** Le Sénégal est à l'heure UTC toute l'année : un jour UTC est un jour local. */
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const daysAgo = (count: number) => isoDay(Date.now() - count * DAY_MS);
const shortDay = (day: string) =>
  new Date(day).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDay = (day: string) =>
  new Date(day).toLocaleDateString('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });

export function duration(seconds: number | null): string {
  if (seconds === null) return 'Aucune mesure';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

function problemOf({ from, to }: { from: string; to: string }): string | null {
  if (!from || !to) return 'Choisissez les deux dates';
  if (from > to) return 'Choisissez une date de début qui précède la fin';
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS >= STATISTICS_MAX_DAYS)
    return 'Choisissez une période d’un an au plus';
  return null;
}

// Ouvert aux trois rôles, avec la même étendue que les statistiques.
const loadServices = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/queues', queuesSchema, signal);

/** Fréquentation et délais. Les filtres s'appliquent à tout ce qui suit. */
export function Statistics() {
  const queues = useResource(loadServices);
  const [period, setPeriod] = useState('30');
  const [custom, setCustom] = useState(() => ({ from: daysAgo(29), to: daysAgo(0) }));
  const [serviceId, setServiceId] = useState('');
  const isCustom = period === CUSTOM;
  const from = isCustom ? custom.from : daysAgo(Number(period) - 1);
  const to = isCustom ? custom.to : '';
  const problem = isCustom ? problemOf(custom) : null;

  const names = new Map(queues.data?.map((item) => [item.serviceId, item.serviceName.fr]));
  return (
    <Card title="Statistiques">
      <div className="desk__filters">
        <SelectField
          label="Période"
          value={period}
          onChange={(event) => setPeriod(event.target.value)}
        >
          {Object.entries(PERIODS).map(([days, label]) => (
            <option key={days} value={days}>
              {label}
            </option>
          ))}
          <option value={CUSTOM}>Choisir les dates</option>
        </SelectField>
        {isCustom && (
          <>
            <TextField
              label="Du"
              type="date"
              value={custom.from}
              onChange={(event) => setCustom({ ...custom, from: event.target.value })}
            />
            <TextField
              label="Au"
              type="date"
              value={custom.to}
              onChange={(event) => setCustom({ ...custom, to: event.target.value })}
            />
          </>
        )}
        <SelectField
          label="Service"
          value={serviceId}
          onChange={(event) => setServiceId(event.target.value)}
        >
          <option value="">Tous les services</option>
          {byName([...names], ([, name]) => name).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectField>
      </div>
      {problem ? (
        <Notice status="warning" title={problem} />
      ) : (
        <Figures {...{ from, to, serviceId, names }} />
      )}
    </Card>
  );
}

function Figures({
  from,
  to,
  serviceId,
  names,
}: {
  from: string;
  /** Vide : jusqu'à aujourd'hui. */
  to: string;
  serviceId: string;
  names: ReadonlyMap<string, string>;
}) {
  const statistics = useResource(
    useCallback(
      (api: ApiClient, signal: AbortSignal) => {
        const query = new URLSearchParams({
          from,
          ...(to && { to }),
          ...(serviceId && { serviceId }),
        });
        return api.get(`/v1/monitoring/statistics?${query}`, statisticsViewSchema, signal);
      },
      [from, to, serviceId],
    ),
  );
  useInterval(statistics.reload, REFRESH_MS);
  // Au changement d'un filtre, les chiffres précédents restent en place, estompés.
  const [shown, setShown] = useState<StatisticsView>();
  if (statistics.data && statistics.data !== shown) setShown(statistics.data);
  const waiting = !statistics.data && !statistics.error;
  const resource = waiting ? { ...statistics, data: shown } : statistics;
  return (
    <Loaded resource={resource} loading="Chargement des statistiques…">
      {(view) => (
        <div className="supervision__figures" aria-busy={waiting}>
          <Overview view={view} />
          <ByService view={view} names={names} />
          <Cases cases={view.cases} />
        </div>
      )}
    </Loaded>
  );
}

function Overview({ view: { from, to, sessions } }: { view: StatisticsView }) {
  return (
    <>
      <p className="desk__note">
        Du {longDay(from)} au {longDay(to)}
      </p>
      <dl className="tiles">
        <Tile label="Sessions">{sessions.total}</Tile>
        <Tile label="Reçues par un opérateur">{sessions.assisted}</Tile>
        <Tile label="Abandonnées avant l’accueil">{sessions.abandoned}</Tile>
        <Tile label="Attente moyenne">{duration(sessions.averageWaitSeconds)}</Tile>
        <Tile label="Durée moyenne avec l’opérateur">
          {duration(sessions.averageDurationSeconds)}
        </Tile>
      </dl>
      {sessions.total > 0 ? (
        <SessionsChart {...{ from, to }} byDay={sessions.byDay} />
      ) : (
        <p>Aucune session sur cette période.</p>
      )}
    </>
  );
}

// --- Sessions dans le temps ---------------------------------------------------

export interface Column {
  from: string;
  to: string;
  total: number;
  assisted: number;
  abandoned: number;
}

/** Une colonne par jour, ou par semaine sur une longue période. Un jour sans session vaut zéro. */
export function columnsOf(
  from: string,
  to: string,
  byDay: StatisticsView['sessions']['byDay'],
): Column[] {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
  const size = days > MAX_COLUMNS ? 7 : 1;
  const columns = Array.from({ length: Math.ceil(days / size) }, (_, index): Column => {
    const start = Date.parse(from) + index * size * DAY_MS;
    const end = isoDay(start + (size - 1) * DAY_MS);
    return { from: isoDay(start), to: end < to ? end : to, total: 0, assisted: 0, abandoned: 0 };
  });
  for (const { day, total, assisted, abandoned } of byDay) {
    const column = columns[Math.floor((Date.parse(day) - Date.parse(from)) / DAY_MS / size)];
    if (!column) continue;
    column.total += total;
    column.assisted += assisted;
    column.abandoned += abandoned;
  }
  return columns;
}

const spanOf = ({ from, to }: Column) =>
  from === to ? longDay(from) : `Du ${shortDay(from)} au ${shortDay(to)}`;

/** Plafond de l'échelle : un nombre rond, pair pour que le milieu soit entier. */
export function ceiling(max: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.max(max, 2)));
  return [1, 2, 4, 6, 8, 10].map((step) => step * unit).find((value) => value >= Math.max(max, 2))!;
}

function SessionsChart({
  from,
  to,
  byDay,
}: {
  from: string;
  to: string;
  byDay: StatisticsView['sessions']['byDay'];
}) {
  const columns = columnsOf(from, to, byDay);
  const weekly = columns.some((item) => item.from !== item.to);
  const title = `Sessions par ${weekly ? 'semaine' : 'jour'}`;
  const top = ceiling(Math.max(...columns.map(({ total }) => total)));
  const [pointed, setPointed] = useState<number | null>(null);
  const last = columns.length - 1;
  const index = pointed === null ? null : Math.min(pointed, last);
  const column = index === null ? undefined : columns[index];

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const place = Math.floor(((event.clientX - left) / width) * columns.length);
    setPointed(Math.max(0, Math.min(last, place)));
  };
  const move = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setPointed((at) => Math.max(0, Math.min(last, (at ?? last) + step)));
  };

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <div className="chart__area">
        <div className="chart__scale" aria-hidden="true">
          <span>{top}</span>
          <span>{top / 2}</span>
          <span>0</span>
        </div>
        <div
          className="chart__plot"
          role="slider"
          tabIndex={0}
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={index ?? last}
          aria-valuetext={sentence(columns[index ?? last]!)}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setPointed(null)}
          onFocus={() => setPointed((at) => at ?? last)}
          onBlur={() => setPointed(null)}
          onKeyDown={move}
        >
          {columns.map((item, place) => (
            <span key={item.from} className="chart__slot" data-pointed={place === index}>
              <span
                className="chart__bar"
                style={{ height: `${(item.total / top) * 100}%` }}
                data-empty={item.total === 0}
              />
            </span>
          ))}
          {column && index !== null && (
            <div
              className="chart__tip"
              data-side={index > last / 2 ? 'left' : 'right'}
              style={{ '--at': (index + 0.5) / columns.length } as CSSProperties}
            >
              <strong>
                {column.total} session{column.total > 1 && 's'}
              </strong>
              <span>{spanOf(column)}</span>
              <span>
                {column.assisted} reçue{column.assisted > 1 && 's'}, {column.abandoned} abandonnée
                {column.abandoned > 1 && 's'}
              </span>
            </div>
          )}
        </div>
        <div className="chart__dates" aria-hidden="true">
          <span>{shortDay(from)}</span>
          <span>{shortDay(to)}</span>
        </div>
      </div>
      <details>
        <summary>Voir les chiffres</summary>
        <div className="cp-table" role="region" aria-label={`${title}, en chiffres`} tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">{weekly ? 'Semaine' : 'Jour'}</th>
                <th scope="col">Sessions</th>
                <th scope="col">Reçues</th>
                <th scope="col">Abandonnées</th>
              </tr>
            </thead>
            <tbody>
              {columns
                .filter(({ total }) => total > 0)
                .map((item) => (
                  <tr key={item.from}>
                    <th scope="row">{spanOf(item)}</th>
                    <td>{item.total}</td>
                    <td>{item.assisted}</td>
                    <td>{item.abandoned}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

const sentence = (column: Column) =>
  `${spanOf(column)} : sessions ${column.total}, reçues ${column.assisted}, abandonnées ${column.abandoned}`;

// --- Détail -------------------------------------------------------------------

function ByService({ view, names }: { view: StatisticsView; names: ReadonlyMap<string, string> }) {
  const rows = [...view.sessions.byService].sort((a, b) => b.total - a.total);
  if (rows.length === 0) return null;
  return (
    <section className="desk__form">
      <h3>Par service</h3>
      <div className="cp-table" role="region" aria-label="Sessions par service" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col">Sessions</th>
              <th scope="col">Reçues</th>
              <th scope="col">Abandonnées</th>
              <th scope="col">Attente moyenne</th>
              <th scope="col">Durée moyenne</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.serviceId ?? 'general'}>
                <th scope="row">
                  {row.serviceId === null
                    ? 'Aide générale ou service non choisi'
                    : (names.get(row.serviceId) ?? 'Autre service')}
                </th>
                <td>{row.total}</td>
                <td>{row.assisted}</td>
                <td>{row.abandoned}</td>
                <td>{duration(row.averageWaitSeconds)}</td>
                <td>{duration(row.averageDurationSeconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Cases({ cases }: { cases: StatisticsView['cases'] }) {
  if (cases.length === 0) return null;
  return (
    <section className="desk__form">
      <h3>Dossiers déposés sur la période, selon leur statut actuel</h3>
      <dl className="tiles">
        {cases.map(({ status, count }) => (
          <Tile key={status} label={STATES[status]}>
            {count}
          </Tile>
        ))}
      </dl>
    </section>
  );
}
