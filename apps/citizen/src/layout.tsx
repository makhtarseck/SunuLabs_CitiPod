import { Button, Icon, Stepper, useConnection } from '@citipod/ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGES } from './i18n/index.js';

/** Cadre commun à tous les écrans de la borne : en-tête, contenu et état de la liaison. */
export function KioskLayout({ children }: { children: ReactNode }) {
  return (
    <div className="kiosk" onContextMenu={(event) => event.preventDefault()}>
      <KioskHeader />
      <main className="kiosk__main">{children}</main>
      <KioskFooter />
    </div>
  );
}

function KioskHeader() {
  const { t } = useTranslation();
  return (
    <header className="kiosk__header">
      <div className="kiosk__brand">
        <svg className="kiosk__logo" viewBox="0 0 84 34" role="img" aria-label="SunuCorp">
          <path d="M12 10C28 2 48 2 64 9" stroke="#facc15" strokeWidth="3" fill="none" />
          <path d="M44 9C52 6 60 6 68 10" stroke="#ff8a80" strokeWidth="2.5" fill="none" />
          <text x="0" y="28" fill="#fff" fontSize="16">
            SunuCorp
          </text>
        </svg>
        <div>
          <p className="kiosk__name">CitiPod</p>
          <p>{t('subtitle')}</p>
        </div>
      </div>
      <div className="kiosk__country">
        <svg className="kiosk__flag" viewBox="0 0 36 24" aria-hidden="true">
          <path d="M0 0h12v24H0z" fill="#00853f" />
          <path d="M12 0h12v24H12z" fill="#fdef42" />
          <path d="M24 0h12v24H24z" fill="#e31b23" />
          <path
            d="m18 7 1.3 4h4.2l-3.4 2.4 1.3 4L18 15l-3.4 2.4 1.3-4-3.4-2.4h4.2z"
            fill="#00853f"
          />
        </svg>
        <div>
          <strong>{t('country')}</strong>
          <p>{t('tagline')}</p>
        </div>
      </div>
    </header>
  );
}

function KioskFooter() {
  const { t } = useTranslation();
  const state = useConnection();
  return (
    <footer className="kiosk__footer">
      <p role="status" data-testid="connection" data-state={state}>
        <Icon name={state === 'offline' ? 'wifi_off' : 'wifi'} />
        {t(`connection.${state}`)}
      </p>
      <p>
        <Icon name="verified_user" />
        {t('privacy')}
      </p>
    </footer>
  );
}

export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  return (
    <nav className="kiosk__languages" aria-label={t('chooseLanguage')}>
      {LANGUAGES.map(({ code, label }) => {
        const selected = i18n.resolvedLanguage === code;
        return (
          <Button
            key={code}
            lang={code}
            variant={selected ? 'primary' : 'secondary'}
            aria-pressed={selected}
            onClick={() => void i18n.changeLanguage(code)}
          >
            {label}
          </Button>
        );
      })}
    </nav>
  );
}

/** Avancement de la démarche, avec un retour quand il est encore possible. */
export function Steps({ current, onBack }: { current: number; onBack?: () => void }) {
  const { t } = useTranslation();
  const steps = ['service', 'procedure', 'connection', 'processing'] as const;
  return (
    <div className="kiosk__steps">
      {onBack && (
        <Button variant="secondary" icon="chevron_left" onClick={onBack}>
          {t('back')}
        </Button>
      )}
      <Stepper
        label={t('steps.label')}
        steps={steps.map((step) => t(`steps.${step}`))}
        current={current}
      />
    </div>
  );
}
