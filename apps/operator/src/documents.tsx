import {
  type CommandView,
  commandsSchema,
  type FormView,
  peripheralsSchema,
  type SessionView,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Dialog,
  Notice,
  useAction,
  useInterval,
  useResource,
} from '@citipod/ui';
import { type ExpectedFile, expectedFiles, FileList } from '@citipod/ui/form';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { COMMANDS } from './labels.js';

const PATH = '/v1/operator/session';
const SIGNALS = ['command.changed'] as const;
/** L'état d'un périphérique n'est pas signalé : il se relit. */
const REFRESH_MS = 10_000;
const EDITABLE: readonly SessionView['state'][] = ['FORM_ACTIVE', 'DATA_COLLECTION'];
const RUNNING: readonly CommandView['status'][] = ['PENDING', 'RECEIVED', 'ACCEPTED', 'RUNNING'];

const loadPeripherals = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/peripherals`, peripheralsSchema, signal);
const loadCommands = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/commands`, commandsSchema, signal);

const FILES = { provided: 'Reçue', missing: 'Obligatoire', optional: 'Facultative' };

/** Pièces du dossier, numérisées sur la borne à la demande de l'opérateur. */
export function DocumentDesk({
  form,
  state,
  onChange,
}: {
  form: FormView;
  state: SessionView['state'];
  onChange: () => void;
}) {
  const peripherals = useResource(loadPeripherals);
  const commands = useResource(loadCommands, SIGNALS);
  useInterval(peripherals.reload, REFRESH_MS);
  // Une commande peut expirer sans que la borne réponde.
  useInterval(commands.reload, REFRESH_MS);
  const [viewed, setViewed] = useState<ExpectedFile | null>(null);
  const files = expectedFiles(form, 'fr');
  const editable = EDITABLE.includes(state);

  const scanner = peripherals.data?.peripherals.find(({ operation }) => operation === 'scan');
  const ready = scanner?.status === 'READY';
  const last = commands.data?.find(({ operation }) => operation === 'scan');
  const running = last !== undefined && RUNNING.includes(last.status);

  const scan = useAction(async (api: ApiClient, { kind, code }: ExpectedFile) => {
    await api.send('POST', `${PATH}/commands`, {
      peripheralId: scanner?.id,
      request: { operation: 'scan', parameters: { target: { kind, code } } },
    });
  }, commands.reload);
  const remove = useAction(
    (api, id: string) => api.send('DELETE', `${PATH}/attachments/${id}`),
    onChange,
  );
  const error = scan.error ?? remove.error;
  if (files.length === 0) return null;

  return (
    <Card
      title="Pièces"
      aside={
        peripherals.data && (
          <Chip status={ready ? 'success' : 'warning'}>
            {ready
              ? 'Scanner prêt'
              : peripherals.data.agentConnected
                ? 'Scanner indisponible'
                : 'Borne sans périphériques'}
          </Chip>
        )
      }
    >
      <FileList files={files} labels={FILES}>
        {(file) => (
          <div className="desk__actions">
            {file.attachmentId && (
              <Button variant="secondary" onClick={() => setViewed(file)}>
                Voir
              </Button>
            )}
            {editable && file.attachmentId && (
              <Button
                variant="secondary"
                disabled={remove.busy}
                onClick={() => remove.run(file.attachmentId!)}
              >
                Retirer
              </Button>
            )}
            {editable && !file.photo && !file.attachmentId && (
              <Button
                icon="scanner"
                disabled={!ready || running || scan.busy}
                onClick={() => scan.run(file)}
              >
                Numériser
              </Button>
            )}
          </div>
        )}
      </FileList>
      {editable && files.some(({ photo, attachmentId }) => photo && !attachmentId) && (
        <p>La prise de photo depuis la console n’est pas encore disponible.</p>
      )}
      {last && last.status !== 'COMPLETED' && (
        <Notice status={running ? 'neutral' : 'warning'} title={COMMANDS[last.status]}>
          {running && 'Demandez au citoyen de poser le document sur le scanner.'}
        </Notice>
      )}
      {error && <Notice status="error" title={error.message} />}
      {viewed?.attachmentId && (
        <DocumentViewer
          title={viewed.label}
          path={`${PATH}/attachments/${viewed.attachmentId}`}
          onClose={() => setViewed(null)}
        />
      )}
    </Card>
  );
}

/** Pièces d'un collègue que l'on aide : consultation seulement. */
export function GuestDocuments({ form }: { form: FormView }) {
  const [viewed, setViewed] = useState<ExpectedFile | null>(null);
  const files = expectedFiles(form, 'fr');
  if (files.length === 0) return null;
  return (
    <Card title="Pièces">
      <FileList files={files} labels={FILES}>
        {(file) =>
          file.attachmentId && (
            <Button variant="secondary" onClick={() => setViewed(file)}>
              Voir
            </Button>
          )
        }
      </FileList>
      {viewed?.attachmentId && (
        <DocumentViewer
          title={viewed.label}
          path={`/v1/operator/invitation/attachments/${viewed.attachmentId}`}
          onClose={() => setViewed(null)}
        />
      )}
    </Card>
  );
}

/** Affiche une pièce dans la page. Rien n'est enregistré sur le poste. */
export function DocumentViewer({
  title,
  path,
  onClose,
}: {
  title: string;
  path: string;
  onClose: () => void;
}) {
  const load = useCallback(
    (api: ApiClient, signal: AbortSignal) => api.download(path, signal),
    [path],
  );
  const { data, error } = useResource(load);
  const url = useMemo(() => data && URL.createObjectURL(data), [data]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return (
    <Dialog
      title={title}
      onCancel={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          Fermer
        </Button>
      }
    >
      {error && <Notice status="error" title={error.message} />}
      {!url && !error && <p role="status">Chargement…</p>}
      {url &&
        (data?.type === 'application/pdf' ? (
          // Pleine largeur, sans les boutons d'enregistrement et d'impression du navigateur.
          <iframe className="viewer" title={title} src={`${url}#toolbar=0&navpanes=0&view=FitH`} />
        ) : (
          <img className="viewer" alt={title} src={url} />
        ))}
    </Dialog>
  );
}
