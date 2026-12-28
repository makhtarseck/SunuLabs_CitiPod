import { type CommandView, isAssisted, localize, type SessionView } from '@citipod/shared';
import { Button, Card, Dialog, Notice, useAction } from '@citipod/ui';
import { CallView } from '@citipod/ui/video';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Steps } from '../layout.js';
import { Requirements } from './browse.js';
import { Delivery, isPrinting, Printing, useCommands } from './devices.js';
import { FormPanel } from './form.js';
import type { SessionScreenProps } from './waiting.js';

const INTERRUPTED = {
  OPERATOR_DISCONNECTED: 'call.operatorLost',
  CONNECTION_LOST: 'call.recovering',
  SESSION_RECOVERY: 'call.recovering',
} as const;

const SENT: readonly SessionView['state'][] = ['SUBMISSION', 'DOCUMENT_DELIVERY'];

export function CallScreen({ session, service, onChange }: SessionScreenProps) {
  const { t, i18n } = useTranslation();
  const [leaving, setLeaving] = useState(false);
  const [photographing, setPhotographing] = useState(false);
  // Une coupure ne change pas ce qui est déjà transmis.
  const submitted = SENT.includes(session.resumeState ?? session.state);
  const end = useAction(
    (api) => api.send('POST', `/v1/terminal/session/${submitted ? 'close' : 'cancel'}`),
    onChange,
  );
  const { commands, reload } = useCommands();
  // Partir maintenant laisserait des feuilles à la personne suivante.
  const printing = submitted && isPrinting(commands);
  const labels = useMemo(
    () => ({
      title: t('call.title'),
      citizen: t('call.citizen'),
      self: t('call.self'),
      microphone: t('call.microphone'),
      camera: t('call.camera'),
      speaker: t('call.speaker'),
      end: t('call.end'),
      connecting: t('call.connecting'),
      reconnecting: t('call.reconnecting'),
      waiting: t('call.waiting'),
      elsewhere: t('call.elsewhere'),
      resumeHere: t('call.resumeHere'),
      deviceProblem: t('call.deviceProblem'),
      allowSound: t('call.allowSound'),
    }),
    [t],
  );
  const interruption = INTERRUPTED[session.state as keyof typeof INTERRUPTED];
  const name = session.service
    ? localize(session.service.name, i18n.resolvedLanguage ?? 'fr')
    : t('help.title');

  return (
    <>
      <Steps current={submitted ? 4 : 3} />
      <div>
        <h1>{t('call.title')}</h1>
        <p>
          <strong>{name}</strong> – {t('call.live')}
        </p>
      </div>
      {interruption && <Notice status="warning" title={t(interruption)} />}
      <div className="kiosk__call">
        <CallView
          // Un autre opérateur, c'est une autre salle.
          key={session.operator?.id}
          path="/v1/terminal/session/video"
          labels={labels}
          layout="stack"
          cameraBusy={photographing}
          onEnd={() => setLeaving(true)}
        />
        <div className="kiosk__panel">
          {/* Après une coupure, quelqu'un d'autre a pu s'installer : rien ne reste affiché. */}
          {isAssisted(session.state) && (
            <Assistance
              session={session}
              service={service}
              commands={commands}
              onCommand={reload}
              onCamera={setPhotographing}
              onLeave={() => setLeaving(true)}
            />
          )}
        </div>
      </div>
      {leaving && (
        <Dialog
          title={t(submitted ? 'finish.title' : 'call.leaveTitle')}
          onCancel={() => setLeaving(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setLeaving(false)}>
                {t('call.stay')}
              </Button>
              <Button
                variant={submitted ? 'primary' : 'danger'}
                disabled={end.busy || printing}
                onClick={() => end.run()}
              >
                {t('call.leave')}
              </Button>
            </>
          }
        >
          <p>{t(submitted ? 'finish.hint' : 'call.leaveHint')}</p>
          {printing && <Notice status="warning" title={t('finish.printing')} />}
          {end.error && (
            <Notice
              status="error"
              title={t(end.error.temporary ? 'errors.network' : 'call.askOperator')}
            />
          )}
        </Dialog>
      )}
    </>
  );
}

/** Ce qui se fait avec l'opérateur : la démarche, les périphériques, la remise. */
function Assistance({
  session,
  service,
  commands,
  onCommand,
  onCamera,
  onLeave,
}: Pick<SessionScreenProps, 'session' | 'service'> & {
  commands: readonly CommandView[];
  onCommand: () => void;
  onCamera: (used: boolean) => void;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const { state } = session;
  return (
    <>
      {state === 'CONNECTED' && (
        <>
          <Card title={t('call.guideTitle')}>
            <p>{t('call.guide')}</p>
          </Card>
          {service && <Requirements service={service} />}
        </>
      )}
      {state === 'DOCUMENT_DELIVERY' && (
        <>
          <Printing commands={commands} />
          <Delivery />
        </>
      )}
      <FormPanel session={session} commands={commands} onCommand={onCommand} onCamera={onCamera} />
      {state === 'DOCUMENT_DELIVERY' && (
        <Card title={t('finish.card')}>
          <p>{t('finish.erased')}</p>
          <Button size="large" icon="task_alt" onClick={onLeave}>
            {t('finish.action')}
          </Button>
        </Card>
      )}
    </>
  );
}
