import { type CatalogService, localize, type SessionView } from '@citipod/shared';
import { Button, Card, Icon, type IconName, Notice, useAction, useInterval } from '@citipod/ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Steps } from '../layout.js';
import { Requirements } from './browse.js';

/** La place change quand d'autres citoyens sont servis, ce qui n'est pas signalé à cette borne. */
const REFRESH_MS = 10_000;

export interface SessionScreenProps {
  session: SessionView;
  service: CatalogService | undefined;
  onChange: () => void;
}

export function Waiting({ session, service, onChange }: SessionScreenProps) {
  const { t, i18n } = useTranslation();
  const answering = session.state === 'CONNECTING';
  useInterval(onChange, REFRESH_MS);
  const leave = useAction(
    (api) =>
      answering
        ? api.send('POST', '/v1/terminal/session/cancel')
        : api.send('DELETE', '/v1/terminal/session/queue'),
    onChange,
  );

  const { waiting, terminal } = session;
  const name = session.service
    ? localize(session.service.name, i18n.resolvedLanguage ?? 'fr')
    : t('help.title');
  const seconds = waiting?.estimatedSeconds;
  return (
    <>
      <Steps current={2} />
      <div>
        <h1>{t(answering ? 'waiting.answering' : 'waiting.title')}</h1>
        <p>
          {t('waiting.request')} <strong>{name}</strong>
        </p>
      </div>
      <div className="kiosk__waiting">
        <div className="kiosk__search" role="status">
          <div className="kiosk__ring">
            <Icon name="support_agent" />
          </div>
          <p>{t(answering ? 'waiting.stay' : 'waiting.searching')}</p>
        </div>
        <Card>
          <dl className="kiosk__facts">
            {waiting && (
              <>
                <Fact icon="groups" label={t('waiting.position')}>
                  {waiting.position}
                </Fact>
                <Fact icon="schedule" label={t('waiting.time')}>
                  {seconds == null
                    ? t('waiting.unknown')
                    : t('waiting.minutes', { count: Math.max(1, Math.round(seconds / 60)) })}
                </Fact>
              </>
            )}
            <Fact icon="location_on" label={t('waiting.center')}>
              {terminal.center.name}
            </Fact>
          </dl>
        </Card>
      </div>
      {seconds === null && <Notice title={t('waiting.nobody')} />}
      {service && <Requirements service={service} />}
      {leave.error && <Notice status="error" title={t('errors.network')} />}
      <Button
        variant="secondary"
        size="large"
        className="kiosk__action"
        icon="cancel"
        disabled={leave.busy}
        onClick={() => leave.run()}
      >
        {t(answering ? 'waiting.cancel' : 'waiting.leave')}
      </Button>
    </>
  );
}

function Fact({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div>
      <dt>
        <Icon name={icon} />
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}
