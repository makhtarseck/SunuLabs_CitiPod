import { queuesSchema, sessionListSchema } from '@citipod/shared';
import {
  type ApiClient,
  Card,
  Chip,
  formatElapsed,
  Notice,
  useInterval,
  useNow,
  useResource,
} from '@citipod/ui';
import { LANGUAGES, placeOf, serviceOf } from './labels.js';

const loadWaiting = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/sessions?state=QUEUED&limit=100', sessionListSchema, signal);
const loadQueues = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/queues', queuesSchema, signal);
const SIGNALS = ['queue.changed'] as const;
const REFRESH_MS = 30_000;

/** Demandes en attente sur les services de la personne, la plus ancienne en premier. */
export function WaitingList() {
  const { data, error, reload } = useResource(loadWaiting, SIGNALS);
  const now = useNow();
  useInterval(reload, REFRESH_MS);
  const items = (data?.items ?? []).toSorted((a, b) =>
    (a.queuedAt ?? '').localeCompare(b.queuedAt ?? ''),
  );
  return (
    <Card
      title="File d’attente"
      aside={
        <Chip status={items.length > 0 ? 'warning' : 'neutral'}>{items.length} en attente</Chip>
      }
    >
      {error && <Notice status="error" title="File d’attente non mise à jour" />}
      {data && items.length === 0 && <p>Personne n’attend pour vos services.</p>}
      <ul className="waiting">
        {items.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{serviceOf(item)}</strong>
              <span>
                {placeOf(item)} · {LANGUAGES[item.language]}
              </span>
            </div>
            <time>{formatElapsed(item.queuedAt, now)}</time>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Pour un superviseur : les files, et les opérateurs qui les servent. */
export function QueueTable() {
  const { data, error, reload } = useResource(loadQueues, SIGNALS);
  const now = useNow();
  useInterval(reload, REFRESH_MS);
  return (
    <Card title="Services">
      {error && <Notice status="error" title="Files non mises à jour" />}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col">File</th>
              <th scope="col">En attente</th>
              <th scope="col">Plus longue attente</th>
              <th scope="col">Opérateurs libres</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((queue) => (
              <tr key={queue.id}>
                <th scope="row">{queue.serviceName.fr}</th>
                <td>
                  <Chip status={queue.isOpen ? 'success' : 'error'}>
                    {queue.isOpen ? 'Ouverte' : 'Fermée'}
                  </Chip>
                </td>
                <td>{queue.waiting}</td>
                <td>{queue.oldestQueuedAt ? formatElapsed(queue.oldestQueuedAt, now) : '–'}</td>
                <td>
                  {queue.operatorsFree} sur {queue.operatorsOnDuty}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
