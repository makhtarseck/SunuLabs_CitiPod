import {
  type CatalogService,
  catalogSchema,
  currentSessionSchema,
  isCallOpen,
} from '@citipod/shared';
import { type ApiClient, Notice, useResource } from '@citipod/ui';
import { useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { i18n } from './i18n/index.js';
import { Browse } from './screens/browse.js';
import { CallScreen } from './screens/call.js';
import { Closed, Goodbye, OutOfService, StillThere } from './screens/pauses.js';
import { Waiting } from './screens/waiting.js';

const loadSession = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/terminal/session', currentSessionSchema, signal);
const SIGNALS = ['session.changed', 'terminal.changed'] as const;

/** Montre l'écran qui correspond à l'état de la session, tenu par l'API. */
export function Journey() {
  const { t, i18n: current } = useTranslation();
  const language = current.resolvedLanguage ?? 'fr';
  const { data, error, reload } = useResource(loadSession, SIGNALS);
  const loadCatalog = useCallback(
    (api: ApiClient, signal: AbortSignal) =>
      api.get(`/v1/catalog/services?language=${language}`, catalogSchema, signal),
    [language],
  );
  const catalog = useResource(loadCatalog);
  const session = data?.session ?? null;

  // Page rechargée pendant une session : elle reprend dans la langue du citoyen. L'objet rendu par
  // `useTranslation` change avec la langue : en dépendre ici annulerait le retour au français.
  const sessionId = session?.id;
  const sessionLanguage = session?.language;
  useEffect(() => {
    if (sessionId && sessionLanguage) void i18n.changeLanguage(sessionLanguage);
  }, [sessionId, sessionLanguage]);

  if (!data)
    return (
      <div className="kiosk__center">
        {error ? (
          <Notice status="warning" title={t('unavailable.title')}>
            {t('unavailable.hint')}
          </Notice>
        ) : (
          <p role="status">{t('connection.connecting')}</p>
        )}
      </div>
    );

  if (!session && data.inMaintenance) return <OutOfService />;
  if (!session || session.state === 'SERVICE_SELECTION')
    return <Browse catalog={catalog} hasSession={session !== null} onChange={reload} />;

  const service: CatalogService | undefined = catalog.data?.find(
    (item) => item.id === session.service?.id,
  );
  const props = { session, service, onChange: reload };
  if (session.state === 'SESSION_CLOSING') return <Goodbye onChange={reload} />;
  if (isCallOpen(session)) return <CallScreen {...props} />;
  if (session.state === 'QUEUED' || session.state === 'CONNECTING') return <Waiting {...props} />;
  if (session.state === 'SERVICE_UNAVAILABLE') return <Closed onChange={reload} />;
  return <StillThere onChange={reload} />;
}
