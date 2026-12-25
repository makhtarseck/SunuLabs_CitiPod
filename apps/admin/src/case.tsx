import {
  canMoveCase,
  type CaseDetail,
  caseDetailSchema,
  type CaseStatus,
  localize,
  MAX_ATTACHMENT_BYTES,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Dialog,
  DocumentViewer,
  Field,
  Notice,
  TextField,
  useAction,
  useResource,
} from '@citipod/ui';
import { useAuth } from '@citipod/ui/auth';
import { FORM_LABELS, FormSummary } from '@citipod/ui/form';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CASE_TONES, dateTime, eventLabel, STATES, VIEWS } from './labels.js';

type Decision = 'SUBMITTED' | 'IN_PROGRESS' | 'APPROVED' | 'REJECTED' | 'CLOSED';

/** Actions possibles, dans l'ordre d'affichage. L'API garde le dernier mot. */
const DECISIONS: readonly {
  to: Decision;
  label: string;
  title: string;
  hint: string;
  variant?: 'secondary' | 'danger';
}[] = [
  {
    to: 'SUBMITTED',
    label: 'Valider le dépôt',
    title: 'Valider ce dépôt ?',
    hint: 'Le dossier passe à l’instruction.',
  },
  {
    to: 'APPROVED',
    label: 'Accepter',
    title: 'Accepter ce dossier ?',
    hint: 'Vous pourrez ensuite ajouter le document à remettre au citoyen.',
  },
  {
    to: 'IN_PROGRESS',
    label: 'Prendre en charge',
    title: 'Prendre ce dossier en charge ?',
    hint: 'Vos collègues verront qu’il est en traitement.',
    variant: 'secondary',
  },
  {
    to: 'REJECTED',
    label: 'Refuser',
    title: 'Refuser ce dossier ?',
    hint: 'Cette décision est définitive.',
    variant: 'danger',
  },
  {
    to: 'CLOSED',
    label: 'Clore',
    title: 'Clore ce dossier ?',
    hint: 'Un dossier clos ne change plus.',
    variant: 'secondary',
  },
];

/** Dossier complet. Chaque ouverture est tracée par l'API. */
export function CasePanel({ id, onChange }: { id: string; onChange: () => void }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const load = useCallback(
    (api: ApiClient, signal: AbortSignal) => api.get(`/v1/cases/${id}`, caseDetailSchema, signal),
    [id],
  );
  const { data, error, reload } = useResource(load);
  const close = () => void navigate({ pathname: '/dossiers', search: params.toString() });
  const changed = () => {
    reload();
    onChange();
  };

  return (
    <section className="cases__detail" aria-label="Dossier ouvert">
      <div className="cases__actions">
        <Button variant="secondary" icon="close" onClick={close}>
          Fermer
        </Button>
      </div>
      {error && !data && (
        <Notice status="error" title={error.message}>
          <Button variant="secondary" onClick={reload}>
            Réessayer
          </Button>
        </Notice>
      )}
      {!data && !error && <p role="status">Chargement du dossier…</p>}
      {data && (
        <>
          <Overview detail={data} onChange={changed} />
          <Card title={`Réponses : ${data.form.name.fr}`}>
            <FormSummary form={data.form} labels={FORM_LABELS} />
          </Card>
          <Files detail={data} />
          <History history={data.history} />
        </>
      )}
    </section>
  );
}

function Overview({ detail, onChange }: { detail: CaseDetail; onChange: () => void }) {
  const { roles } = useAuth();
  const [asked, setAsked] = useState<(typeof DECISIONS)[number] | null>(null);
  const { status, transmission } = detail;
  // Tant que le système de l'administration suit le dossier, lui seul le fait avancer.
  const followed = transmission?.status === 'PENDING' || transmission?.status === 'SENT';
  const agency = roles.includes('agency_admin');
  const decisions = followed ? [] : DECISIONS.filter(({ to }) => canMoveCase(status, to));
  return (
    <Card
      title={detail.reference}
      aside={<Chip status={CASE_TONES[status]}>{STATES[status]}</Chip>}
    >
      <dl className="cp-facts">
        <dt>Service</dt>
        <dd>{detail.service.name.fr}</dd>
        <dt>Déposé le</dt>
        <dd>{dateTime(detail.submittedAt)}</dd>
        {detail.externalReference && (
          <>
            <dt>Référence interne</dt>
            <dd>{detail.externalReference}</dd>
          </>
        )}
      </dl>
      {detail.statusNote && (
        <Notice
          status={status === 'REJECTED' ? 'error' : 'neutral'}
          title={status === 'REJECTED' ? 'Motif du refus' : 'Message au citoyen'}
        >
          {detail.statusNote}
        </Notice>
      )}
      {followed && (
        <Notice title="Suivi automatique">
          Le système de l’administration fait avancer ce dossier. Son statut se met à jour dans la
          liste.
        </Notice>
      )}
      {transmission?.status === 'FAILED' && (
        <FailedTransmission {...{ detail, agency, onChange }} />
      )}
      {decisions.length > 0 && (
        <div className="cases__actions">
          {decisions.map((decision) => (
            <Button
              key={decision.to}
              variant={decision.variant ?? 'primary'}
              onClick={() => setAsked(decision)}
            >
              {decision.label}
            </Button>
          ))}
        </div>
      )}
      {!followed && (status === 'APPROVED' || status === 'DOCUMENT_AVAILABLE') && (
        <DeliveredDocument {...{ detail, agency, onChange }} />
      )}
      {asked && (
        <DecisionDialog
          detail={detail}
          decision={asked}
          onDone={() => setAsked(null)}
          onChange={onChange}
        />
      )}
    </Card>
  );
}

function DecisionDialog({
  detail: { id, externalReference },
  decision: { to, title, hint, label },
  onDone,
  onChange,
}: {
  detail: CaseDetail;
  decision: (typeof DECISIONS)[number];
  onDone: () => void;
  onChange: () => void;
}) {
  const [note, setNote] = useState('');
  const [reference, setReference] = useState(externalReference ?? '');
  const rejecting = to === 'REJECTED';
  const numbering = to === 'IN_PROGRESS' || to === 'APPROVED';
  const move = useAction(async (api) => {
    await api.send('PUT', `/v1/cases/${id}/status`, {
      status: to satisfies CaseStatus,
      ...(rejecting && { note: note.trim() }),
      ...(numbering && reference.trim() && { externalReference: reference.trim() }),
    });
    onDone();
  }, onChange);
  return (
    <Dialog
      title={title}
      onCancel={onDone}
      actions={
        <>
          <Button variant="secondary" onClick={onDone}>
            Annuler
          </Button>
          <Button
            variant={rejecting ? 'danger' : 'primary'}
            disabled={move.busy || (rejecting && !note.trim())}
            onClick={() => move.run()}
          >
            {label}
          </Button>
        </>
      }
    >
      <p>{hint}</p>
      {rejecting && (
        <Field label="Motif" help="Il sera transmis au citoyen." required>
          {(ids) => (
            <textarea
              className="cp-input"
              rows={4}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              {...ids}
            />
          )}
        </Field>
      )}
      {numbering && (
        <TextField
          label="Référence interne"
          help="Facultatif : le numéro du dossier dans votre propre système."
          maxLength={100}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
      )}
      {move.error && (
        <Notice
          status="error"
          title={
            move.error.status === 409
              ? 'Ce dossier a changé entre-temps : fermez cette fenêtre pour voir son état'
              : move.error.message
          }
        />
      )}
    </Dialog>
  );
}

interface Followup {
  detail: CaseDetail;
  /** Les actions sur l'envoi et le document délivré sont réservées à l'administration. */
  agency: boolean;
  onChange: () => void;
}

function FailedTransmission({ detail: { id, transmission }, agency, onChange }: Followup) {
  const retry = useAction(
    (api) => api.send('POST', `/v1/cases/${id}/transmission/retry`),
    onChange,
  );
  return (
    <Notice status="error" title="L’envoi à l’administration a échoué">
      <p>Relancez-le une fois la cause corrigée, ou traitez le dossier ici.</p>
      {transmission?.errorCode && <p>Code : {transmission.errorCode}</p>}
      {agency && (
        <Button
          variant="secondary"
          icon="refresh"
          disabled={retry.busy}
          onClick={() => retry.run()}
        >
          Relancer l’envoi
        </Button>
      )}
      {retry.error && <p>{retry.error.message}</p>}
    </Notice>
  );
}

/** Un seul document par dossier : le suivant le remplace. C'est le code qu'imprime la borne. */
const DELIVERED_CODE = 'document';

function DeliveredDocument({ detail: { id, attachments }, agency, onChange }: Followup) {
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const send = useAction(async (api, chosen: File) => {
    await api.upload('PUT', `/v1/cases/${id}/documents/${DELIVERED_CODE}`, chosen);
    setFile(null);
  }, onChange);
  const present = attachments.some(({ kind }) => kind === 'DELIVERED');
  if (!agency)
    return present ? null : (
      <p>L’administrateur de l’agence doit ajouter le document à remettre.</p>
    );

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    const problem =
      chosen.type !== 'application/pdf'
        ? 'Choisissez un fichier PDF'
        : chosen.size > MAX_ATTACHMENT_BYTES
          ? 'Ce fichier dépasse 10 Mo'
          : null;
    setRefused(problem);
    setFile(problem ? null : chosen);
  };
  return (
    <>
      {/* Le bouton du navigateur suivrait la langue de la machine. */}
      <input
        ref={picker}
        hidden
        type="file"
        accept="application/pdf"
        aria-label="Document délivré, en PDF"
        onChange={(event) => {
          choose(event.target.files?.[0]);
          // Permet de choisir de nouveau le même fichier.
          event.target.value = '';
        }}
      />
      <div className="cases__actions">
        <Button
          variant={present ? 'secondary' : 'primary'}
          icon="attach_file"
          onClick={() => picker.current?.click()}
        >
          {present ? 'Remplacer le document délivré' : 'Ajouter le document à remettre'}
        </Button>
        <span className="cases__note">PDF, 10 Mo au plus</span>
      </div>
      {refused && <Notice status="error" title={refused} />}
      {file && (
        <Dialog
          title="Ajouter ce document ?"
          onCancel={() => setFile(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setFile(null)}>
                Annuler
              </Button>
              <Button disabled={send.busy} onClick={() => send.run(file)}>
                {send.busy ? 'Envoi…' : 'Ajouter'}
              </Button>
            </>
          }
        >
          <p>
            <strong>{file.name}</strong>
          </p>
          <p>
            Il pourra être remis au citoyen à la borne. Vérifiez qu’il concerne bien ce dossier
            {present && ' : il remplacera le document actuel'}.
          </p>
          {send.error && <Notice status="error" title={send.error.message} />}
        </Dialog>
      )}
    </>
  );
}

function Files({ detail }: { detail: CaseDetail }) {
  const [viewed, setViewed] = useState<{ title: string; path: string } | null>(null);
  const { id, attachments, requiredDocuments, form } = detail;
  const fields = form.definition.sections.flatMap((section) => section.fields);
  const titleOf = ({ kind, code }: CaseDetail['attachments'][number]) => {
    if (kind === 'DELIVERED') return 'Document délivré';
    const label =
      kind === 'SUPPORTING'
        ? requiredDocuments.find((item) => item.code === code)?.label
        : fields.find((item) => item.key === code)?.label;
    // Une pièce peut ne plus être demandée depuis le dépôt.
    return label ? localize(label, 'fr') : code;
  };
  const line = (key: string, title: string, note: ReactNode, path: string) => (
    <li key={key} data-provided>
      <span>
        <strong>{title}</strong>
        {note}
      </span>
      <Button
        variant="secondary"
        aria-label={`Voir ${title}`}
        onClick={() => setViewed({ title, path })}
      >
        Voir
      </Button>
    </li>
  );
  return (
    <Card title="Pièces">
      <ul className="cp-files">
        {attachments.map((item) =>
          line(
            item.id,
            titleOf(item),
            dateTime(item.createdAt),
            `/v1/cases/${id}/attachments/${item.id}`,
          ),
        )}
        {line('receipt', 'Récépissé', 'Remis au citoyen au dépôt', `/v1/cases/${id}/receipt`)}
      </ul>
      {viewed && <DocumentViewer {...viewed} onClose={() => setViewed(null)} />}
    </Card>
  );
}

function History({ history }: { history: CaseDetail['history'] }) {
  const views = history.filter(({ action }) => VIEWS.includes(action));
  const steps = history.filter(({ action }) => !VIEWS.includes(action));
  const list = (events: CaseDetail['history']) => (
    <ol className="cases__history">
      {events.map((event, index) => (
        <li key={index}>
          <time dateTime={event.at}>{dateTime(event.at)}</time>
          <span>
            {eventLabel(event)}
            {event.by && ` – ${event.by}`}
          </span>
        </li>
      ))}
    </ol>
  );
  return (
    <Card title="Historique">
      {list(steps)}
      {views.length > 0 && (
        <details>
          <summary>Consultations ({views.length})</summary>
          {list(views)}
        </details>
      )}
    </Card>
  );
}
