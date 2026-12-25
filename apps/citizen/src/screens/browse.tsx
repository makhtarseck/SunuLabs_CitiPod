import type { CatalogService } from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  ChoiceCard,
  Icon,
  IconBadge,
  Notice,
  type Resource,
  useAction,
} from '@citipod/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { lookOf, readable } from '../categories.js';
import { LanguageSwitcher, Steps } from '../layout.js';
import { useIdle } from '../use-idle.js';

/** Sans geste pendant ce délai, la borne revient à l'accueil pour la personne suivante. */
const IDLE_MS = 90_000;

/** Choix du service. Rien n'est enregistré tant que le citoyen ne demande pas un opérateur. */
export function Browse({
  catalog,
  hasSession,
  onChange,
}: {
  catalog: Resource<CatalogService[]>;
  hasSession: boolean;
  onChange: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [category, setCategory] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const language = i18n.resolvedLanguage;

  const request = useAction(async (api: ApiClient, wanted: string | null) => {
    if (!hasSession) await api.send('POST', '/v1/terminal/session', { language });
    await api.send('PUT', '/v1/terminal/session/queue', { serviceId: wanted, language });
  }, onChange);
  const leave = useAction((api) => api.send('POST', '/v1/terminal/session/cancel'), onChange);

  const back = () => {
    setCategory(null);
    setServiceId(null);
  };
  useIdle(() => {
    back();
    void i18n.changeLanguage('fr');
    if (hasSession) leave.run();
  }, IDLE_MS);

  const nameOf = (code: string) => t(`categories.${code}.name`, { defaultValue: readable(code) });
  const services = catalog.data ?? [];
  const failure = request.error && (
    <Notice
      status="error"
      title={t(request.error.temporary ? 'errors.network' : 'errors.closed')}
    />
  );

  if (category === null) {
    const categories = [...new Set(services.map((item) => item.category))];
    return (
      <>
        <LanguageSwitcher />
        <div className="kiosk__intro">
          <h1>{t('welcome')}</h1>
          <p>{t('chooseService')}</p>
        </div>
        {failure}
        {catalog.error && !catalog.data && <Notice status="warning" title={t('errors.network')} />}
        {catalog.data?.length === 0 && <Notice title={t('noService')} />}
        <div className="kiosk__choices">
          {categories.map((code) => (
            <ChoiceCard
              key={code}
              {...lookOf(code)}
              title={nameOf(code)}
              description={t(`categories.${code}.hint`, { defaultValue: '' })}
              onClick={() => setCategory(code)}
            />
          ))}
        </div>
        <button
          type="button"
          className="kiosk__help"
          disabled={request.busy}
          onClick={() => request.run(null)}
        >
          <span className="kiosk__help-icon">
            <Icon name="support_agent" />
          </span>
          <span>
            <strong>{t('help.title')}</strong>
            {t('help.hint')}
          </span>
          <Icon name="chevron_right" />
        </button>
      </>
    );
  }

  const selected = services.find((item) => item.id === serviceId);
  return (
    <>
      <Steps current={1} onBack={back} />
      <div className="kiosk__title">
        <IconBadge {...lookOf(category)} />
        <div>
          <h1>{nameOf(category)}</h1>
          <p>{t('chooseProcedure')}</p>
        </div>
      </div>
      <div className="kiosk__choices">
        {services
          .filter((item) => item.category === category)
          .map((item) => (
            <ChoiceCard
              key={item.id}
              {...lookOf(category)}
              title={item.name}
              {...(item.description && { description: item.description })}
              selected={item.id === serviceId}
              onClick={() => setServiceId(item.id)}
            />
          ))}
      </div>
      {selected && <Requirements service={selected} />}
      {failure}
      <Button
        size="large"
        className="kiosk__action"
        icon="support_agent"
        iconEnd="chevron_right"
        disabled={!selected || request.busy}
        onClick={() => selected && request.run(selected.id)}
      >
        {t('continue')}
      </Button>
    </>
  );
}

/** Pièces à préparer et frais du service. */
export function Requirements({ service }: { service: CatalogService }) {
  const { t, i18n } = useTranslation();
  const { requiredDocuments, feeAmount } = service;
  if (requiredDocuments.length === 0 && feeAmount === 0) return null;
  return (
    <Card title={t('documents.title')}>
      {requiredDocuments.length > 0 && (
        <ul className="kiosk__documents">
          {requiredDocuments.map(({ code, label, mandatory }) => (
            <li key={code}>
              <Icon name="id_card" />
              {label}
              {!mandatory && ` (${t('documents.optional')})`}
            </li>
          ))}
        </ul>
      )}
      {feeAmount > 0 && (
        <p>{t('fee', { amount: feeAmount.toLocaleString(i18n.resolvedLanguage) })}</p>
      )}
    </Card>
  );
}
