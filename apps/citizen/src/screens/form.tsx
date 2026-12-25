import { commandsSchema, localize, type SessionView } from '@citipod/shared';
import { type ApiClient, Button, Card, Icon, Notice, useAction, useResource } from '@citipod/ui';
import {
  expectedFiles,
  FileList,
  FormFields,
  type FormLabels,
  FormSummary,
  type SharedForm,
  useSharedForm,
} from '@citipod/ui/form';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

const PATH = '/v1/terminal/session/form';
const FILLING: readonly SessionView['state'][] = ['FORM_ACTIVE', 'DATA_COLLECTION'];
const ERRORS = ['too_short', 'too_long', 'too_small', 'too_big', 'future', 'integer'] as const;

function useFormLabels(): FormLabels {
  const { t, i18n } = useTranslation();
  return useMemo(() => {
    const names = [
      'yes',
      'no',
      'empty',
      'choose',
      'day',
      'month',
      'year',
      'line',
      'city',
      'region',
      'provided',
    ] as const;
    return {
      ...(Object.fromEntries(names.map((name) => [name, t(`form.${name}`)])) as Record<
        (typeof names)[number],
        string
      >),
      language: i18n.resolvedLanguage ?? 'fr',
      errors: {
        invalid: t('form.errors.invalid'),
        ...Object.fromEntries(ERRORS.map((code) => [code, t(`form.errors.${code}`)])),
      },
    };
  }, [t, i18n.resolvedLanguage]);
}

/** Formulaire de la démarche : saisie, accord, puis récépissé. Vide tant que rien n'est ouvert. */
export function FormPanel({ session }: { session: SessionView }) {
  const { t } = useTranslation();
  const shared = useSharedForm(PATH, 'CITIZEN');
  const labels = useFormLabels();
  const { form, problem } = shared.state;
  const { state } = session;
  if (!form || state === 'CONNECTED') return null;
  if (form.case.submittedAt) return <Receipt session={session} shared={shared} />;

  const files = expectedFiles(form, labels.language);
  const documents = files.length > 0 && (
    <Card title={t('files.title')}>
      <FileList
        files={files}
        labels={{
          provided: t('files.provided'),
          missing: t('files.missing'),
          optional: t('documents.optional'),
        }}
      />
    </Card>
  );
  const saved = form.case.savedAt && (
    <Notice title={t('form.saved')}>
      <span className="cp-reference">{form.case.reference}</span>
    </Notice>
  );
  if (state === 'CITIZEN_CONFIRMATION')
    return <Agreement shared={shared} labels={labels} documents={documents} />;

  const writing = FILLING.includes(state) && form.holder === 'CITIZEN';
  return (
    <>
      <Scanning files={files} />
      {saved}
      <Card title={localize(form.template.name, labels.language)}>
        {!writing && (
          <Notice title={t(FILLING.includes(state) ? 'form.operatorWrites' : 'form.reviewing')} />
        )}
        {problem && (
          <Notice
            status="warning"
            title={t(problem === 'offline' ? 'form.offline' : 'form.refused')}
          />
        )}
        {writing ? (
          <>
            <p>{t('form.hint')}</p>
            <FormFields shared={shared} labels={labels} />
          </>
        ) : (
          <FormSummary form={form} labels={labels} />
        )}
      </Card>
      {documents}
    </>
  );
}

/** Le citoyen relit et donne son accord. Rien n'est transmis sans lui. */
function Agreement({
  shared,
  labels,
  documents,
}: {
  shared: SharedForm;
  labels: FormLabels;
  documents: ReactNode;
}) {
  const { t } = useTranslation();
  const { reload, state } = shared;
  const confirm = useAction(
    (api, revision: number) => api.send('POST', `${PATH}/confirm`, { revision }),
    reload,
  );
  const edit = useAction((api) => api.send('POST', `${PATH}/edit`), reload);
  const { form } = state;
  if (!form) return null;
  const error = confirm.error ?? edit.error;
  const busy = confirm.busy || edit.busy;
  const agreed = form.confirmedAt !== null;
  return (
    <>
      <Card title={t('agreement.title')}>
        <p>{t('agreement.hint')}</p>
        <FormSummary form={form} labels={labels} />
      </Card>
      {documents}
      {agreed ? (
        <Notice status="success" title={t('agreement.given')}>
          {t('agreement.next')}
        </Notice>
      ) : (
        <Button
          size="large"
          icon="check_circle"
          disabled={busy}
          onClick={() => confirm.run(form.revision)}
        >
          {t('agreement.accept')}
        </Button>
      )}
      <Button size="large" variant="secondary" disabled={busy} onClick={() => edit.run()}>
        {t('agreement.correct')}
      </Button>
      {error && (
        <Notice
          status="error"
          title={t(error.temporary ? 'errors.network' : 'agreement.changed')}
        />
      )}
    </>
  );
}

const loadCommands = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/terminal/session/commands', commandsSchema, signal);
const SIGNALS = ['command.changed'] as const;
const WAITING = ['PENDING', 'RECEIVED', 'ACCEPTED', 'RUNNING'];

/** Dit au citoyen quoi poser sur le scanner. */
function Scanning({ files }: { files: ReturnType<typeof expectedFiles> }) {
  const { t } = useTranslation();
  const { data } = useResource(loadCommands, SIGNALS);
  const command = data?.find(
    ({ operation, status }) => operation === 'scan' && WAITING.includes(status),
  );
  if (!command) return null;
  const { target } = command.parameters;
  const file = files.find(({ kind, code }) => kind === target?.kind && code === target.code);
  return (
    <Notice status="warning" title={t('files.scanning')}>
      {file?.label}
    </Notice>
  );
}

function Receipt({ session, shared }: { session: SessionView; shared: SharedForm }) {
  const { t, i18n } = useTranslation();
  const { form } = shared.state;
  const submittedAt = form?.case.submittedAt;
  if (!form || !submittedAt) return null;
  const language = i18n.resolvedLanguage ?? 'fr';
  return (
    <>
      <div className="kiosk__success">
        <Icon name="task_alt" className="kiosk__mark" />
        <h2>{t('receipt.title')}</h2>
        <p>{t('receipt.reference')}</p>
        <strong className="cp-reference">{form.case.reference}</strong>
        <p>{t('receipt.keep')}</p>
      </div>
      <Card title={t('receipt.summary')}>
        <dl className="cp-summary">
          <dt>{t('receipt.procedure')}</dt>
          <dd>{localize(form.template.name, language)}</dd>
          <dt>{t('receipt.administration')}</dt>
          <dd>{session.service?.administration.name}</dd>
          <dt>{t('waiting.center')}</dt>
          <dd>{session.terminal.center.name}</dd>
          <dt>{t('receipt.date')}</dt>
          <dd>
            {new Date(submittedAt).toLocaleString(language === 'en' ? 'en-GB' : 'fr-FR', {
              dateStyle: 'long',
              timeStyle: 'short',
              timeZone: 'Africa/Dakar',
            })}
          </dd>
        </dl>
      </Card>
      <Notice title={t('receipt.end')} />
    </>
  );
}
