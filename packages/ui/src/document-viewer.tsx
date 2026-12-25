import { useCallback, useEffect, useMemo } from 'react';
import type { ApiClient } from './api/client.js';
import { useResource } from './backend.js';
import { Button } from './button.js';
import { Dialog, Notice } from './feedback.js';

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
          <iframe
            className="cp-viewer"
            title={title}
            src={`${url}#toolbar=0&navpanes=0&view=FitH`}
          />
        ) : (
          <img className="cp-viewer" alt={title} src={url} />
        ))}
    </Dialog>
  );
}
