import { catalogSchema, type SessionView } from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Dialog,
  formatElapsed,
  Icon,
  Notice,
  useAction,
  useNow,
  useResource,
} from '@citipod/ui';
import { CallView } from '@citipod/ui/video';
import { FORM_LABELS, FormSummary, useSharedForm } from '@citipod/ui/form';
import { useState } from 'react';
import { InviteDialog, TransferDialog } from './colleagues.js';
import { DeviceCard, useDevices } from './devices.js';
import { DocumentDesk, GuestDocuments } from './documents.js';
import { FormDesk } from './form.js';
import { CALL, LANGUAGES, placeOf, serviceOf, STATES } from './labels.js';
import { WaitingList } from './queues.js';

const loadCatalog = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/catalog/services', catalogSchema, signal);

const INTERRUPTED: readonly SessionView['state'][] = [
  'CONNECTION_LOST',
  'OPERATOR_DISCONNECTED',
  'SESSION_RECOVERY',
];

interface Props {
  session: SessionView;
  onChange: () => void;
}

/** Session en cours : l'appel, la demande, et ce que l'opérateur peut en faire. */
export function SessionDesk({ session, onChange, onClose }: Props & { onClose: () => void }) {
  const [dialog, setDialog] = useState<'close' | 'invite' | 'transfer' | null>(null);
  const resume = useAction((api) => api.send('POST', '/v1/operator/session/resume'), onChange);
  const close = useAction((api) => api.send('POST', '/v1/operator/session/close'), onChange);
  const dismiss = useAction((api) => api.send('DELETE', '/v1/operator/session/guest'), onChange);
  const shared = useSharedForm('/v1/operator/session/form', 'OPERATOR');
  const devices = useDevices();
  const { state, guest } = session;
  const interrupted = INTERRUPTED.includes(state);
  const recovering = interrupted && state !== 'CONNECTION_LOST';
  const hide = () => setDialog(null);

  return (
    <main className="desk">
      <h1 className="cp-hidden">Session en cours</h1>
      <div className="desk__column">
        <Card title="Visioconférence">
          <CallView
            key={session.id}
            path="/v1/operator/session/video"
            labels={CALL}
            layout="inset"
            onEnd={() => setDialog('close')}
          />
        </Card>
        <Card title="Gestion de session">
          {guest && (
            <div className="desk__guest">
              <span>
                <strong>{guest.displayName}</strong>{' '}
                {session.guestJoinedAt ? 'est dans l’appel' : 'n’a pas encore répondu'}
              </span>
              <Button variant="secondary" disabled={dismiss.busy} onClick={() => dismiss.run()}>
                Retirer
              </Button>
            </div>
          )}
          {dismiss.error && <Notice status="error" title={dismiss.error.message} />}
          <div className="desk__actions">
            <Button
              variant="secondary"
              icon="person_add"
              disabled={interrupted || guest !== null}
              onClick={() => setDialog('invite')}
            >
              Inviter
            </Button>
            <Button
              variant="secondary"
              icon="swap_horiz"
              disabled={interrupted}
              onClick={() => setDialog('transfer')}
            >
              Transférer
            </Button>
          </div>
        </Card>
      </div>
      <div className="desk__column">
        {state === 'CONNECTION_LOST' && (
          <Notice status="warning" title="La borne a perdu la connexion">
            La session reprendra à son retour. Vous pouvez aussi la terminer.
          </Notice>
        )}
        {recovering && (
          <Notice status="warning" title="Est-ce toujours la même personne ?">
            <p>
              La session a été coupée et quelqu’un d’autre a pu s’installer. Vérifiez à l’image
              avant de reprendre.
            </p>
            {resume.error && <p>{resume.error.message}</p>}
            <Button disabled={resume.busy} onClick={() => resume.run()}>
              Oui, reprendre
            </Button>
          </Notice>
        )}
        {interrupted ? (
          shared.state.form && (
            <Card title={shared.state.form.template.name.fr}>
              <FormSummary form={shared.state.form} labels={FORM_LABELS} />
            </Card>
          )
        ) : (
          <FormDesk session={session} shared={shared} devices={devices} onChange={onChange} />
        )}
      </div>
      <div className="desk__column">
        <RequestCard session={session} documents={state === 'CONNECTED'} />
        {shared.state.form && state !== 'CONNECTED' && (
          <DocumentDesk form={shared.state.form} state={state} shared={shared} devices={devices} />
        )}
        {!interrupted && <DeviceCard devices={devices} />}
        <WaitingList />
      </div>
      {dialog === 'invite' && <InviteDialog onClose={hide} onChange={onChange} />}
      {dialog === 'transfer' && (
        <TransferDialog session={session} onClose={hide} onChange={onChange} />
      )}
      {dialog === 'close' && (
        <Dialog
          title="Terminer la session ?"
          onCancel={hide}
          actions={
            <>
              <Button variant="secondary" onClick={hide}>
                Continuer l’appel
              </Button>
              <Button
                variant="danger"
                disabled={close.busy}
                onClick={() => {
                  onClose();
                  close.run();
                }}
              >
                Terminer
              </Button>
            </>
          }
        >
          <p>L’appel est coupé et la borne efface ce qu’elle affiche.</p>
          {close.error && <Notice status="error" title={close.error.message} />}
        </Dialog>
      )}
    </main>
  );
}

function RequestCard({
  session,
  documents: listed = true,
}: {
  session: SessionView;
  /** Pièces du catalogue, tant que le dossier n'a pas sa propre liste. */
  documents?: boolean;
}) {
  const now = useNow();
  const { data: services } = useResource(loadCatalog);
  const documents = services?.find(({ id }) => id === session.service?.id)?.requiredDocuments ?? [];
  const status = INTERRUPTED.includes(session.state) ? 'warning' : 'success';
  return (
    <Card title={serviceOf(session)} aside={<Chip status={status}>{STATES[session.state]}</Chip>}>
      <dl className="cp-facts">
        <dt>Administration</dt>
        <dd>{session.service?.administration.name ?? 'À préciser avec le citoyen'}</dd>
        <dt>Borne</dt>
        <dd>
          {session.terminal.code}, {placeOf(session)}
        </dd>
        <dt>Langue choisie</dt>
        <dd>{LANGUAGES[session.language]}</dd>
        <dt>Durée</dt>
        <dd>
          <time>{formatElapsed(session.connectedAt, now)}</time>
        </dd>
      </dl>
      {listed && documents.length > 0 && (
        <>
          <h3>Pièces à demander</h3>
          <ul className="documents">
            {documents.map(({ code, label, mandatory }) => (
              <li key={code}>
                <Icon name="id_card" /> {label}
                {!mandatory && ' (facultatif)'}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Appel d'un collègue, rejoint après invitation. */
export function GuestDesk({ session, onChange }: Props) {
  const leave = useAction((api) => api.send('DELETE', '/v1/operator/invitation'), onChange);
  const { form } = useSharedForm('/v1/operator/invitation/form', null).state;
  return (
    <main className="desk">
      <h1 className="cp-hidden">Session en cours</h1>
      <div className="desk__column">
        <Card title="Visioconférence">
          <CallView
            key={session.id}
            path="/v1/operator/invitation/video"
            labels={{ ...CALL, end: 'Quitter' }}
            layout="inset"
            onEnd={() => leave.run()}
          />
          {leave.error && <Notice status="error" title={leave.error.message} />}
        </Card>
      </div>
      <div className="desk__column">
        <Notice title={`Vous aidez ${session.operator?.displayName ?? 'un collègue'}`}>
          Votre collègue garde la session. Vous pouvez quitter l’appel à tout moment.
        </Notice>
        {form && (
          <Card title={form.template.name.fr}>
            <FormSummary form={form} labels={FORM_LABELS} />
          </Card>
        )}
      </div>
      <div className="desk__column">
        <RequestCard session={session} documents={!form} />
        {form && <GuestDocuments form={form} />}
      </div>
    </main>
  );
}
