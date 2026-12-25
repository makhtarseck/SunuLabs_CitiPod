import { hasAnyRole, queuesSchema, type QueueView } from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Notice,
  useAction,
  useInterval,
  useResource,
} from '@citipod/ui';
import { useAuth } from '@citipod/ui/auth';
import { useState } from 'react';
import { byName, FormDialog, Loaded, useMe } from './common.js';
import { ROUTING, time } from './labels.js';

const REFRESH_MS = 15_000;

const load = (api: ApiClient, signal: AbortSignal) => api.get('/v1/queues', queuesSchema, signal);

/** Files d'attente : une par service. Les ouvrir ou les fermer, et voir qui attend. */
export function Queues() {
  const { roles } = useAuth();
  const queues = useResource(load);
  const me = useMe();
  useInterval(queues.reload, REFRESH_MS);
  const [closing, setClosing] = useState<QueueView | null>(null);
  const platform = hasAnyRole(roles, ['super_admin']);
  const own = me.data?.administrationId;
  const open = useAction(
    (api, id: string) => api.send('PATCH', `/v1/queues/${id}`, { isOpen: true }),
    queues.reload,
  );
  return (
    <main className="cp-main desk">
      <h1>Files d’attente</h1>
      {open.error && <Notice status="error" title={open.error.message} />}
      <Loaded resource={queues} loading="Chargement des files…">
        {(items) => (
          <Card>
            {items.length === 0 && <p>Aucune file : elle est créée avec le service.</p>}
            {items.length > 0 && (
              <div className="cp-table">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Service</th>
                      <th scope="col">Traitement</th>
                      <th scope="col">En attente</th>
                      <th scope="col">Opérateurs libres</th>
                      <th scope="col">État</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byName(items, ({ serviceName }) => serviceName.fr).map((queue) => (
                      <tr key={queue.id}>
                        <th scope="row">{queue.serviceName.fr}</th>
                        <td>{ROUTING[queue.routingMode]}</td>
                        <td>
                          {queue.waiting}
                          {queue.oldestQueuedAt && (
                            <span className="desk__note">depuis {time(queue.oldestQueuedAt)}</span>
                          )}
                        </td>
                        <td>
                          {queue.operatorsFree} sur {queue.operatorsOnDuty} en service
                        </td>
                        <td>
                          <Chip status={queue.isOpen ? 'success' : 'error'}>
                            {queue.isOpen ? 'Ouverte' : 'Fermée'}
                          </Chip>
                        </td>
                        <td>
                          {(platform || queue.administrationId === own) && (
                            <Button
                              variant="secondary"
                              disabled={open.busy}
                              aria-label={`${queue.isOpen ? 'Fermer' : 'Ouvrir'} la file ${queue.serviceName.fr}`}
                              onClick={() =>
                                queue.isOpen ? setClosing(queue) : open.run(queue.id)
                              }
                            >
                              {queue.isOpen ? 'Fermer' : 'Ouvrir'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </Loaded>
      {closing && (
        <Close queue={closing} onDone={() => setClosing(null)} onChange={queues.reload} />
      )}
    </main>
  );
}

function Close({
  queue,
  onDone,
  onChange,
}: {
  queue: QueueView;
  onDone: () => void;
  onChange: () => void;
}) {
  const close = useAction(async (api) => {
    await api.send('PATCH', `/v1/queues/${queue.id}`, { isOpen: false });
    onDone();
  }, onChange);
  return (
    <FormDialog
      title={`Fermer la file ${queue.serviceName.fr} ?`}
      submit="Fermer la file"
      danger
      action={close}
      onSubmit={() => close.run()}
      onCancel={onDone}
    >
      <p>
        Les nouvelles demandes seront refusées à la borne. Les personnes déjà en attente seront
        servies.
      </p>
    </FormDialog>
  );
}
