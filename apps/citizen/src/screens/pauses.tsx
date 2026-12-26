import { Button, Icon, Notice, useAction } from '@citipod/ui';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitcher } from '../layout.js';

/** Assez long pour être lu, et bien plus court que le délai laissé par l'API. */
const GOODBYE_MS = 8_000;

interface Props {
  onChange: () => void;
}

/** Fin de session. Aucune donnée n'est affichée, puis la borne est rendue à la personne suivante. */
export function Goodbye({ onChange }: Props) {
  const { t, i18n } = useTranslation();
  const { run, busy } = useAction(async (api) => {
    await api.send('POST', '/v1/terminal/session/cleaned');
    await i18n.changeLanguage('fr');
  }, onChange);
  useEffect(() => {
    const timer = setTimeout(() => run(), GOODBYE_MS);
    return () => clearTimeout(timer);
  }, [run]);
  return (
    <div className="kiosk__center">
      <Icon name="task_alt" className="kiosk__mark" />
      <h1>{t('goodbye.title')}</h1>
      <p>{t('goodbye.hint')}</p>
      <Button size="large" disabled={busy} onClick={() => run()}>
        {t('goodbye.done')}
      </Button>
    </div>
  );
}

/** Un technicien a mis la borne en maintenance. L'écran disparaît seul à la remise en service. */
export function OutOfService() {
  const { t } = useTranslation();
  return (
    <div className="kiosk__center">
      <Icon name="build" className="kiosk__mark kiosk__mark--stopped" />
      <h1>{t('maintenance.title')}</h1>
      <p>{t('maintenance.hint')}</p>
      <LanguageSwitcher />
    </div>
  );
}

/** Le service a fermé pendant l'attente. */
export function Closed({ onChange }: Props) {
  const { t } = useTranslation();
  const leave = useAction((api) => api.send('DELETE', '/v1/terminal/session/queue'), onChange);
  return (
    <div className="kiosk__center">
      <Notice status="warning" title={t('closed.title')}>
        {t('closed.hint')}
      </Notice>
      {leave.error && <Notice status="error" title={t('errors.network')} />}
      <Button size="large" disabled={leave.busy} onClick={() => leave.run()}>
        {t('closed.other')}
      </Button>
    </div>
  );
}

/** Après une coupure, une autre personne a pu s'installer devant la borne : on demande. */
export function StillThere({ onChange }: Props) {
  const { t } = useTranslation();
  const resume = useAction((api) => api.send('POST', '/v1/terminal/session/resume'), onChange);
  const stop = useAction((api) => api.send('POST', '/v1/terminal/session/cancel'), onChange);
  const busy = resume.busy || stop.busy;
  return (
    <div className="kiosk__center">
      <h1>{t('stillThere.title')}</h1>
      <p>{t('stillThere.hint')}</p>
      {(resume.error ?? stop.error) && <Notice status="error" title={t('errors.network')} />}
      <Button size="large" disabled={busy} onClick={() => resume.run()}>
        {t('stillThere.yes')}
      </Button>
      <Button size="large" variant="secondary" disabled={busy} onClick={() => stop.run()}>
        {t('stillThere.no')}
      </Button>
    </div>
  );
}
