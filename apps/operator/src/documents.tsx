import type { FormView, SessionView } from '@citipod/shared';
import { type ApiClient, Button, Card, DocumentViewer, Notice, useAction } from '@citipod/ui';
import { type ExpectedFile, expectedFiles, FileList, type SharedForm } from '@citipod/ui/form';
import { useState } from 'react';
import { CommandNotice, type Devices } from './devices.js';
import { ReadDialog, readableTypes } from './read-document.js';

const PATH = '/v1/operator/session';
const EDITABLE: readonly SessionView['state'][] = ['FORM_ACTIVE', 'DATA_COLLECTION'];

const FILES = { provided: 'Reçue', missing: 'Obligatoire', optional: 'Facultative' };

/** Pièces du dossier : numérisées ou photographiées sur la borne, à la demande de l'opérateur. */
export function DocumentDesk({
  form,
  state,
  shared,
  devices,
}: {
  form: FormView;
  state: SessionView['state'];
  shared: SharedForm;
  devices: Devices;
}) {
  const [viewed, setViewed] = useState<ExpectedFile | null>(null);
  const [reading, setReading] = useState<ExpectedFile | null>(null);
  const files = expectedFiles(form, 'fr');
  const editable = EDITABLE.includes(state);
  const readable = readableTypes(form).length > 0;

  const acquire = useAction(
    (api: ApiClient, { kind, code, photo }: ExpectedFile) =>
      devices.start(api, {
        operation: photo ? 'capture' : 'scan',
        parameters: { target: { kind, code } },
      }),
    devices.reload,
  );
  const photograph = useAction(
    (api: ApiClient, { kind, code }: ExpectedFile) =>
      devices.start(api, {
        operation: 'photograph',
        parameters: { target: { kind, code } },
      }),
    devices.reload,
  );
  const remove = useAction(
    (api, id: string) => api.send('DELETE', `${PATH}/attachments/${id}`),
    shared.reload,
  );
  const error = acquire.error ?? photograph.error ?? remove.error;
  if (files.length === 0) return null;

  return (
    <Card title="Pièces">
      <FileList files={files} labels={FILES}>
        {(file) => (
          <div className="desk__actions">
            {file.attachmentId && (
              <Button variant="secondary" onClick={() => setViewed(file)}>
                Voir
              </Button>
            )}
            {editable && file.attachmentId && !file.photo && readable && (
              <Button variant="secondary" icon="id_card" onClick={() => setReading(file)}>
                Lire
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
            {editable && !file.attachmentId && (
              <Button
                icon={file.photo ? 'photo_camera' : 'scanner'}
                disabled={!devices.ready(file.photo ? 'capture' : 'scan') || acquire.busy}
                onClick={() => acquire.run(file)}
              >
                {file.photo ? 'Prendre la photo' : 'Numériser'}
              </Button>
            )}
            {editable && !file.attachmentId && !file.photo && (
              <Button
                variant="secondary"
                icon="photo_camera"
                disabled={!devices.ready('photograph') || photograph.busy}
                onClick={() => photograph.run(file)}
              >
                Demander une photo
              </Button>
            )}
          </div>
        )}
      </FileList>
      {editable && (
        <CommandNotice command={devices.commands.find(({ operation }) => operation !== 'print')} />
      )}
      {error && <Notice status="error" title={error.message} />}
      {viewed?.attachmentId && (
        <DocumentViewer
          title={viewed.label}
          path={`${PATH}/attachments/${viewed.attachmentId}`}
          onClose={() => setViewed(null)}
        />
      )}
      {reading?.attachmentId && (
        <ReadDialog
          file={{ ...reading, attachmentId: reading.attachmentId }}
          form={form}
          shared={shared}
          onClose={() => setReading(null)}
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
