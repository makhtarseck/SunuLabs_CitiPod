import {
  type CaseLookup,
  caseLookupSchema,
  deliveredSchema,
  type SessionView,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Check,
  Chip,
  Notice,
  TextField,
  useAction,
  useResource,
} from '@citipod/ui';
import { CASE_STATES } from '@citipod/ui/form';
import { useState } from 'react';
import { type Devices, Print } from './devices.js';

const PATH = '/v1/operator/session';
const SIGNALS = ['session.changed'] as const;

/** Dossier d'une visite précédente : où il en est, le reprendre, ou remettre son document. */
export function CaseDesk({ session, onChange }: { session: SessionView; onChange: () => void }) {
  const [reference, setReference] = useState('');
  const [found, setFound] = useState<CaseLookup | null>(null);
  const search = useAction(async (api) => {
    setFound(null);
    const body = { reference: reference.trim() };
    setFound(await api.send('POST', `${PATH}/case/lookup`, body, caseLookupSchema));
  });
  return (
    <Card title="Dossier existant">
      <form
        className="transfer"
        onSubmit={(event) => {
          event.preventDefault();
          search.run();
        }}
      >
        <TextField
          label="Numéro de dossier"
          placeholder="CP-XXXX-XXXX-XXXX"
          autoComplete="off"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={search.busy || !reference.trim()}>
          Rechercher
        </Button>
      </form>
      {search.error && <Notice status="error" title={search.error.message} />}
      {found && (
        <FoundCase
          key={found.reference}
          found={found}
          session={session}
          onDone={() => {
            setFound(null);
            setReference('');
            onChange();
          }}
        />
      )}
    </Card>
  );
}

function FoundCase({
  found: { reference, status, statusNote, submittedAt, service },
  session,
  onDone,
}: {
  found: CaseLookup;
  session: SessionView;
  onDone: () => void;
}) {
  const [verified, setVerified] = useState(false);
  const resume = useAction(async (api) => {
    await api.send('POST', `${PATH}/case/resume`, { reference });
    onDone();
  });
  const deliver = useAction(async (api) => {
    await api.send('POST', `${PATH}/case/deliver`, { reference, identityVerified: true });
    onDone();
  });
  const error = resume.error ?? deliver.error;
  const usable = status === 'AWAITING_DOCUMENTS' || status === 'DOCUMENT_AVAILABLE';
  const elsewhere = service.id !== session.service?.id;
  return (
    <>
      <dl className="cp-facts">
        <dt>Démarche</dt>
        <dd>{service.name.fr}</dd>
        <dt>État</dt>
        <dd>
          <Chip status={status === 'DOCUMENT_AVAILABLE' ? 'success' : 'neutral'}>
            {CASE_STATES[status]}
          </Chip>
        </dd>
        {submittedAt && (
          <>
            <dt>Transmis le</dt>
            <dd>
              {new Date(submittedAt).toLocaleDateString('fr-FR', { timeZone: 'Africa/Dakar' })}
            </dd>
          </>
        )}
        {statusNote && (
          <>
            <dt>Motif</dt>
            <dd>{statusNote}</dd>
          </>
        )}
      </dl>
      {usable && elsewhere && (
        <Notice status="warning" title="Dossier d’un autre service">
          Transférez la session vers ce service pour continuer.
        </Notice>
      )}
      {status === 'AWAITING_DOCUMENTS' && !elsewhere && (
        <Button disabled={resume.busy} onClick={() => resume.run()}>
          Reprendre ce dossier
        </Button>
      )}
      {status === 'DOCUMENT_AVAILABLE' && !elsewhere && (
        <>
          <Check
            type="checkbox"
            label="J’ai comparé la personne à l’image avec sa pièce d’identité, et ce dossier est le sien"
            checked={verified}
            onChange={(event) => setVerified(event.target.checked)}
          />
          <Button
            icon="description"
            disabled={!verified || deliver.busy}
            onClick={() => deliver.run()}
          >
            Remettre le document
          </Button>
        </>
      )}
      {error && <Notice status="error" title={error.message} />}
    </>
  );
}

const loadDocuments = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/documents`, deliveredSchema, signal);

/** Documents ouverts sur la borne pour cette personne. */
export function Delivery({ devices }: { devices: Devices }) {
  const { data = [] } = useResource(loadDocuments, SIGNALS);
  return data.map(({ id }, index) => (
    <Card
      key={id}
      title={data.length > 1 ? `Document à remettre ${index + 1}` : 'Document à remettre'}
    >
      <p>Le citoyen peut le lire sur la borne. Imprimez-le, puis terminez la session.</p>
      <Print
        devices={devices}
        label="Imprimer le document"
        document="delivered"
        attachmentId={id}
      />
    </Card>
  ));
}
