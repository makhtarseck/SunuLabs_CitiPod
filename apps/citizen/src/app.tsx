import type { KioskConfig } from '@citipod/shared';
import { BackendProvider } from '@citipod/ui';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { agentToken } from './agent-token.js';
import { KioskLayout, LanguageSwitcher } from './layout.js';

function Home() {
  const { t } = useTranslation();
  return (
    <>
      <LanguageSwitcher />
      <div className="kiosk__intro">
        <h1>{t('welcome')}</h1>
        <p>{t('welcomeHint')}</p>
      </div>
    </>
  );
}

export function App({ config }: { config: KioskConfig }) {
  const getToken = useMemo(() => agentToken(config.agentUrl), [config.agentUrl]);
  return (
    <BackendProvider apiUrl={config.apiUrl} getToken={getToken}>
      <KioskLayout>
        <Home />
      </KioskLayout>
    </BackendProvider>
  );
}
