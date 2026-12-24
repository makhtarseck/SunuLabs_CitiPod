import type { PublicConfig } from '@citipod/shared';
import { ApiStatus, AppHeader, Button } from '@citipod/ui';
import { useTranslation } from 'react-i18next';
import { LANGUAGES } from './i18n/index.js';

export function App({ config }: { config: PublicConfig }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="kiosk" onContextMenu={(event) => event.preventDefault()}>
      <AppHeader subtitle={t('subtitle')} />
      <main className="kiosk__main">
        <h1>{t('welcome')}</h1>
        <section aria-labelledby="language-title">
          <h2 id="language-title">{t('chooseLanguage')}</h2>
          <div className="kiosk__languages">
            {LANGUAGES.map(({ code, label }) => (
              <Button
                key={code}
                size="large"
                lang={code}
                variant={i18n.resolvedLanguage === code ? 'primary' : 'secondary'}
                aria-pressed={i18n.resolvedLanguage === code}
                onClick={() => void i18n.changeLanguage(code)}
              >
                {label}
              </Button>
            ))}
          </div>
        </section>
        <ApiStatus
          apiUrl={config.apiUrl}
          labels={{
            title: t('api.title'),
            loading: t('api.loading'),
            ok: t('api.ok'),
            degraded: t('api.degraded'),
            unreachable: t('api.unreachable'),
          }}
        />
      </main>
    </div>
  );
}
