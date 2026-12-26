import { formFields, isReadable, localize } from '@citipod/shared';
import { Button, Notice } from '@citipod/ui';
import { FormFields, type FormLabels, type SharedForm } from '@citipod/ui/form';
import { useTranslation } from 'react-i18next';
import { type Topic, useVoice, type Voice } from '../voice.js';

/** Saisie au clavier, et à la voix quand l'opérateur l'a activée. */
export function Writing({ shared, labels }: { shared: SharedForm; labels: FormLabels }) {
  return shared.state.form?.voiceEnabled ? (
    <Spoken shared={shared} labels={labels} />
  ) : (
    <FormFields shared={shared} labels={labels} />
  );
}

function Spoken({ shared, labels }: { shared: SharedForm; labels: FormLabels }) {
  const { t } = useTranslation();
  const voice = useVoice(shared.store);
  const { form } = shared.state;
  const several =
    form &&
    formFields(form.definition).filter(({ prefill }) =>
      prefill?.some(({ source }) => source === 'VOICE'),
    ).length > 1;
  return (
    <>
      <div className="kiosk__voice">
        <strong>{t('voice.title')}</strong>
        <p>{t(several ? 'voice.hintAll' : 'voice.hint')}</p>
        <p>{t('voice.privacy')}</p>
        {several && <Speak voice={voice} topic={null} label={t('voice.all')} />}
      </div>
      <FormFields
        shared={shared}
        labels={labels}
        tools={({ key, type, label }) =>
          isReadable(type) && (
            <Speak voice={voice} topic={key} about={localize(label, labels.language)} />
          )
        }
      />
    </>
  );
}

function Speak({
  voice,
  topic,
  label,
  about,
}: {
  voice: Voice;
  topic: Topic;
  label?: string;
  /** Champ concerné, pour un lecteur d'écran. */
  about?: string;
}) {
  const { t } = useTranslation();
  const { phase, outcome } = voice;
  const mine = voice.topic === topic;
  const name = label ?? t('voice.speak');
  return (
    <div className="kiosk__speak">
      {mine && phase === 'listening' ? (
        <Button icon="mic" onClick={() => void voice.finish(topic)}>
          {t('voice.done')}
        </Button>
      ) : (
        <Button
          variant="secondary"
          icon="mic"
          disabled={phase !== 'idle'}
          {...(about && { 'aria-label': `${name} : ${about}` })}
          onClick={() => void voice.start(topic)}
        >
          {name}
        </Button>
      )}
      {mine && phase !== 'idle' && <span role="status">{t(`voice.${phase}`)}</span>}
      {mine &&
        outcome &&
        (outcome.status === 'heard' ? (
          <Notice status="success" title={t('voice.heard', { text: outcome.text })}>
            {outcome.simulated && t('voice.simulated')}
          </Notice>
        ) : (
          <Notice status="warning" title={t(`voice.${outcome.status}`)} />
        ))}
    </div>
  );
}
