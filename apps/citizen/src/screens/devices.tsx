import {
  ACTIVE_COMMAND_STATUSES,
  type CommandView,
  commandsSchema,
  deliveredSchema,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  DocumentViewer,
  Icon,
  Notice,
  useAction,
  useResource,
} from '@citipod/ui';
import type { ExpectedFile } from '@citipod/ui/form';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

const PATH = '/v1/terminal/session';
const COMMAND_SIGNALS = ['command.changed'] as const;
const SESSION_SIGNALS = ['session.changed'] as const;

const loadCommands = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/commands`, commandsSchema, signal);
const loadDocuments = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/documents`, deliveredSchema, signal);

/** Ce que l'opérateur a demandé aux périphériques, du plus récent au plus ancien. */
export function useCommands() {
  const { data = [], reload } = useResource(loadCommands, COMMAND_SIGNALS);
  return { commands: data, reload };
}

const isRunning = ({ status }: CommandView) => ACTIVE_COMMAND_STATUSES.includes(status);

export const isPrinting = (commands: readonly CommandView[]) =>
  commands.some((item) => item.operation === 'print' && isRunning(item));

/** Photo demandée par l'opérateur. Rien n'est pris sans la réponse du citoyen. */
export function PhotoConsent({
  command,
  file,
  procedure,
  onChange,
}: {
  command: CommandView;
  file: ExpectedFile | undefined;
  procedure: string;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const title = useRef<HTMLHeadingElement>(null);
  // La demande arrive pendant que le citoyen écrit, peut-être plus bas dans la page.
  useEffect(() => title.current?.focus(), []);
  const answer = useAction(
    (api, accepted: boolean) =>
      api.send('POST', `${PATH}/commands/${command.id}/consent`, { accepted }),
    onChange,
  );
  return (
    <section className="cp-card kiosk__consent">
      <Icon name="photo_camera" className="kiosk__mark" />
      <h2 ref={title} tabIndex={-1}>
        {t('photo.title')}
      </h2>
      {file && <p>{file.label}</p>}
      <ul className="kiosk__documents">
        {[t('photo.purpose', { procedure }), t('photo.kiosk'), t('photo.again')].map((promise) => (
          <li key={promise}>
            <Icon name="check_circle" /> {promise}
          </li>
        ))}
      </ul>
      {answer.error && (
        <Notice
          status="error"
          title={t(answer.error.temporary ? 'errors.network' : 'photo.expired')}
        />
      )}
      <Button
        size="large"
        icon="photo_camera"
        disabled={answer.busy}
        onClick={() => answer.run(true)}
      >
        {t('photo.accept')}
      </Button>
      <Button
        size="large"
        variant="secondary"
        icon="close"
        disabled={answer.busy}
        onClick={() => answer.run(false)}
      >
        {t('photo.refuse')}
      </Button>
    </section>
  );
}

/** Dit au citoyen quoi faire pendant une numérisation ou une photo. */
export function Acquisition({
  commands,
  files,
}: {
  commands: readonly CommandView[];
  files: readonly ExpectedFile[];
}) {
  const { t } = useTranslation();
  const command = commands.find((item) => item.operation !== 'print' && isRunning(item));
  if (!command) return null;
  return (
    <Notice
      status="warning"
      title={t(command.operation === 'capture' ? 'photo.taking' : 'files.scanning')}
    >
      {targetOf(command, files)?.label}
    </Notice>
  );
}

export const targetOf = (
  { parameters: { target } }: CommandView,
  files: readonly ExpectedFile[],
): ExpectedFile | undefined =>
  files.find(({ kind, code }) => kind === target?.kind && code === target.code);

/** Suivi de l'impression lancée par l'opérateur. */
export function Printing({ commands }: { commands: readonly CommandView[] }) {
  const { t } = useTranslation();
  const last = commands.find(({ operation }) => operation === 'print');
  if (!last) return null;
  if (isRunning(last)) return <Notice title={t('print.running')} />;
  return last.status === 'COMPLETED' ? (
    <Notice status="success" title={t('print.done')} />
  ) : (
    <Notice status="warning" title={t('print.failed')} />
  );
}

/** Documents délivrés par l'administration, ouverts après vérification de l'identité. */
export function Delivery() {
  const { t } = useTranslation();
  const { data = [] } = useResource(loadDocuments, SESSION_SIGNALS);
  const [viewed, setViewed] = useState<string | null>(null);
  if (data.length === 0) return null;
  return (
    <Card title={t('delivery.title')}>
      <p>{t('delivery.hint')}</p>
      {data.map(({ id }, index) => (
        <Button key={id} size="large" icon="description" onClick={() => setViewed(id)}>
          {t('delivery.read')}
          {data.length > 1 && ` ${index + 1}`}
        </Button>
      ))}
      {viewed && <Viewer path={`documents/${viewed}`} onClose={() => setViewed(null)} />}
    </Card>
  );
}

/** Le citoyen revoit sa photo ; l'opérateur peut la reprendre. */
export function PhotoButton({ file }: { file: ExpectedFile }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!file.photo || !file.attachmentId) return null;
  return (
    <>
      <Button variant="secondary" icon="visibility" onClick={() => setOpen(true)}>
        {t('photo.view')}
      </Button>
      {open && (
        <Viewer
          title={file.label}
          path={`attachments/${file.attachmentId}`}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Viewer({ title, path, onClose }: { title?: string; path: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <DocumentViewer
      title={title ?? t('delivery.title')}
      path={`${PATH}/${path}`}
      labels={{
        close: t('viewer.close'),
        loading: t('viewer.loading'),
        failed: t('errors.network'),
      }}
      onClose={onClose}
    />
  );
}
