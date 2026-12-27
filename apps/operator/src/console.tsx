import { isCallOpen, operatorStatusSchema, type SessionView } from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Dialog,
  Notice,
  useAction,
  useNow,
  useResource,
} from '@citipod/ui';
import { useState } from 'react';
import { LANGUAGES, placeOf, serviceOf } from './labels.js';
import { WaitingList } from './queues.js';
import { useRing } from './ring.js';
import { GuestDesk, SessionDesk } from './session.js';

const loadStatus = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/operator', operatorStatusSchema, signal);
const SIGNALS = ['session.changed'] as const;
/** Délai de réponse appliqué par l'API : au-delà, la demande passe à un autre opérateur. */
const ANSWER_SECONDS = 30;

/** Poste de l'opérateur : disponibilité, demande entrante, puis session. */
export function Console() {
  const { data, error, reload } = useResource(loadStatus, SIGNALS);
  const setAvailable = useAction(
    (api: ApiClient, available: boolean) =>
      api.send('PUT', '/v1/operator/availability', { available }),
    reload,
  );

  // Le citoyen peut clore à la borne : l'opérateur doit comprendre pourquoi l'appel a disparu.
  const [last, setLast] = useState<SessionView | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const current = data?.session ?? null;
  if (current && current !== last) setLast(current);
  const endedElsewhere = !current && last?.state === 'DOCUMENT_DELIVERY' && last.id !== closed;

  if (!data)
    return (
      <main className="cp-main">
        {error ? (
          <Notice status="error" title={error.message}>
            <Button variant="secondary" onClick={reload}>
              Réessayer
            </Button>
          </Notice>
        ) : (
          <p role="status">Chargement…</p>
        )}
      </main>
    );

  const { available, session, invitation } = data;
  if (session && isCallOpen(session))
    return (
      <SessionDesk session={session} onChange={reload} onClose={() => setClosed(session.id)} />
    );
  if (invitation?.guestJoinedAt) return <GuestDesk session={invitation} onChange={reload} />;

  return (
    <main className="cp-main home">
      <h1 className="cp-hidden">Mon poste</h1>
      {endedElsewhere && (
        <Notice title="La session est terminée">
          Le citoyen a pu la clôturer à la borne. Ce qui a été transmis est conservé.
        </Notice>
      )}
      <Card
        title="Disponibilité"
        aside={
          <Chip status={available ? 'success' : 'neutral'}>
            {available ? 'En service' : 'En pause'}
          </Chip>
        }
      >
        <p>
          {available
            ? 'La prochaine demande de vos services vous sera proposée.'
            : 'Vous ne recevez aucune demande. Une demande restée sans réponse met aussi en pause.'}
        </p>
        {setAvailable.error && <Notice status="error" title={setAvailable.error.message} />}
        <div>
          <Button
            size="large"
            variant={available ? 'secondary' : 'primary'}
            icon={available ? 'pause_circle' : 'support_agent'}
            disabled={setAvailable.busy}
            onClick={() => setAvailable.run(!available)}
          >
            {available ? 'Passer en pause' : 'Prendre des demandes'}
          </Button>
        </div>
      </Card>
      <WaitingList />
      {session?.state === 'CONNECTING' && (
        <Incoming
          key={`${session.id} ${session.stateChangedAt}`}
          session={session}
          onChange={reload}
        />
      )}
      {invitation && !session && <Invitation session={invitation} onChange={reload} />}
    </main>
  );
}

interface Props {
  session: SessionView;
  onChange: () => void;
}

function Incoming({ session, onChange }: Props) {
  useRing();
  const now = useNow();
  // Compté depuis l'affichage : l'horloge du poste peut différer de celle du serveur.
  const [shownAt] = useState(() => Date.now());
  const left = Math.max(0, ANSWER_SECONDS - Math.floor((now - shownAt) / 1_000));
  const accept = useAction((api) => api.send('POST', '/v1/operator/session/accept'), onChange);
  const decline = useAction(
    (api) => api.send('PUT', '/v1/operator/availability', { available: false }),
    onChange,
  );
  const error = accept.error ?? decline.error;
  const busy = accept.busy || decline.busy;
  return (
    <Dialog
      title="Nouvelle demande"
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={() => decline.run()}>
            Refuser et passer en pause
          </Button>
          <Button icon="call" disabled={busy} onClick={() => accept.run()}>
            Répondre
          </Button>
        </>
      }
    >
      <RequestFacts session={session} />
      <p>
        Il reste <strong>{left} s</strong> pour répondre.
      </p>
      {error && <Notice status="error" title={error.message} />}
    </Dialog>
  );
}

function Invitation({ session, onChange }: Props) {
  useRing();
  const accept = useAction((api) => api.send('POST', '/v1/operator/invitation/accept'), onChange);
  const decline = useAction((api) => api.send('DELETE', '/v1/operator/invitation'), onChange);
  const error = accept.error ?? decline.error;
  const busy = accept.busy || decline.busy;
  return (
    <Dialog
      title={`${session.operator?.displayName ?? 'Un collègue'} vous invite dans son appel`}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={() => decline.run()}>
            Refuser
          </Button>
          <Button icon="call" disabled={busy} onClick={() => accept.run()}>
            Rejoindre
          </Button>
        </>
      }
    >
      <RequestFacts session={session} />
      {error && <Notice status="error" title={error.message} />}
    </Dialog>
  );
}

const RequestFacts = ({ session }: { session: SessionView }) => (
  <dl className="cp-facts">
    <dt>Service</dt>
    <dd>{serviceOf(session)}</dd>
    <dt>Centre</dt>
    <dd>{placeOf(session)}</dd>
    <dt>Langue</dt>
    <dd>{LANGUAGES[session.language]}</dd>
  </dl>
);
