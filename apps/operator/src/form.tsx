import {
  formChoicesSchema,
  formFields,
  type FormHolder,
  type FormView,
  localize,
  missingFields,
  type SessionView,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Notice,
  TextField,
  useAction,
  useResource,
} from '@citipod/ui';
import {
  FormFields,
  FormSummary,
  missingDocuments,
  type SharedForm,
  shownValues,
} from '@citipod/ui/form';
import { useState } from 'react';
import { DocumentViewer } from './documents.js';
import { CASE_STATES, FORM } from './labels.js';

const PATH = '/v1/operator/session';
const FILLING: readonly SessionView['state'][] = ['FORM_ACTIVE', 'DATA_COLLECTION'];

const loadChoices = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/forms`, formChoicesSchema, signal);

/** Formulaire de la session : ouverture, saisie, accord du citoyen et dépôt. */
export function FormDesk({ session, shared }: { session: SessionView; shared: SharedForm }) {
  const { form } = shared.state;
  const { state } = session;
  if (shared.error)
    return (
      <Notice status="error" title="Formulaire non chargé">
        <Button variant="secondary" onClick={shared.reload}>
          Réessayer
        </Button>
      </Notice>
    );
  if (shared.loading) return <p role="status">Chargement du formulaire…</p>;
  if (form?.case.submittedAt)
    return (
      <>
        <Submitted form={form} />
        <OpenForm shared={shared} title="Autre démarche" />
      </>
    );
  if (!form || state === 'CONNECTED')
    return session.service ? (
      <OpenForm shared={shared} title="Démarche" started={form} />
    ) : (
      <Notice title="Aucun service choisi">
        Précisez le besoin avec le citoyen, puis transférez la session vers le service concerné.
      </Notice>
    );
  return <OpenedForm form={form} state={state} shared={shared} />;
}

function OpenForm({
  shared: { reload },
  title,
  started,
}: {
  shared: SharedForm;
  title: string;
  /** Formulaire commencé avant un transfert. */
  started?: FormView | null;
}) {
  const { data, error } = useResource(loadChoices);
  const [reference, setReference] = useState('');
  const open = useAction(
    (api, templateId: string) => api.send('POST', `${PATH}/form`, { templateId }),
    reload,
  );
  const resume = useAction(
    (api) => api.send('POST', `${PATH}/case/resume`, { reference: reference.trim() }),
    reload,
  );
  const busy = open.busy || resume.busy;
  const failure = open.error ?? resume.error;
  return (
    <Card title={title}>
      {error && <Notice status="error" title="Formulaires non chargés" />}
      {data?.length === 0 && <p>Ce service n’a pas encore de formulaire publié.</p>}
      <ul className="waiting">
        {data?.map(({ id, name }) => (
          <li key={id}>
            <strong>{name.fr}</strong>
            <Button icon="description" disabled={busy} onClick={() => open.run(id)}>
              {started?.template.id === id ? 'Continuer' : 'Ouvrir'}
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="transfer"
        onSubmit={(event) => {
          event.preventDefault();
          resume.run();
        }}
      >
        <TextField
          label="Reprendre un dossier sauvegardé"
          placeholder="CP-XXXX-XXXX-XXXX"
          autoComplete="off"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={busy || !reference.trim()}>
          Reprendre
        </Button>
      </form>
      {failure && <Notice status="error" title={failure.message} />}
    </Card>
  );
}

function OpenedForm({
  form,
  state,
  shared,
}: {
  form: FormView;
  state: SessionView['state'];
  shared: SharedForm;
}) {
  const { store, reload } = shared;
  const { problem } = shared.state;
  const filling = FILLING.includes(state);
  const mine = form.holder === 'OPERATOR';
  const [failedAt, setFailedAt] = useState<number>();

  /** Chaque étape attend que la saisie en cours soit enregistrée. */
  const act = async (api: ApiClient, method: 'POST' | 'PUT', path: string, body?: object) => {
    setFailedAt(undefined);
    try {
      await store.settle();
      await api.send(method, `${PATH}/${path}`, body);
    } catch (error) {
      setFailedAt(store.state.form?.revision);
      throw error;
    }
  };
  const step = useAction(
    (api, name: 'review' | 'edit' | 'request-confirmation') => act(api, 'POST', `form/${name}`),
    reload,
  );
  const control = useAction(
    (api, holder: FormHolder) => act(api, 'PUT', 'form/holder', { holder }),
    reload,
  );
  const save = useAction((api) => act(api, 'POST', 'case/save'), reload);
  const busy = step.busy || control.busy || save.busy;
  // Une erreur ne vaut que pour le contenu qui l'a causée : elle disparaît une fois corrigée.
  const error = failedAt === form.revision && (step.error ?? control.error ?? save.error);

  return (
    <Card
      title={form.template.name.fr}
      aside={<span className="cp-reference">{form.case.reference}</span>}
    >
      {filling && (
        <div className="desk__guest control" data-mine={mine}>
          <span>
            <strong>{mine ? 'Vous remplissez' : 'Le citoyen remplit'}</strong>{' '}
            {mine ? 'le citoyen voit votre saisie' : 'vous voyez sa saisie'}
          </span>
          <Button disabled={busy} onClick={() => control.run(mine ? 'CITIZEN' : 'OPERATOR')}>
            {mine ? 'Rendre la main' : 'Prendre la main'}
          </Button>
        </div>
      )}
      {problem && (
        <Notice
          status="warning"
          title={
            problem === 'offline'
              ? 'Connexion instable : la saisie est gardée et sera envoyée'
              : 'Un champ a changé entre-temps : vérifiez-le'
          }
        />
      )}
      {filling && mine ? (
        <FormFields shared={shared} labels={FORM} />
      ) : (
        <FormSummary form={form} labels={FORM} />
      )}
      {error && <Notice status="error" title={error.message} />}
      {filling && (
        <>
          <Missing shared={shared} />
          <div className="desk__actions">
            <Button variant="secondary" icon="save" disabled={busy} onClick={() => save.run()}>
              Sauvegarder
            </Button>
            <Button iconEnd="chevron_right" disabled={busy} onClick={() => step.run('review')}>
              Vérifier le dossier
            </Button>
          </div>
          {form.case.savedAt && (
            <p>
              Sauvegardé 30 jours. À donner au citoyen :{' '}
              <span className="cp-reference">{form.case.reference}</span>
            </p>
          )}
        </>
      )}
      {state === 'REVIEW' && (
        <div className="desk__actions">
          <Button variant="secondary" disabled={busy} onClick={() => step.run('edit')}>
            Corriger
          </Button>
          <Button
            iconEnd="chevron_right"
            disabled={busy}
            onClick={() => step.run('request-confirmation')}
          >
            Demander l’accord du citoyen
          </Button>
        </div>
      )}
      {state === 'CITIZEN_CONFIRMATION' && (
        <Submission form={form} reload={reload} onEdit={() => step.run('edit')} busy={busy} />
      )}
    </Card>
  );
}

/** Ce qui empêche encore de vérifier le dossier. */
function Missing({ shared: { state } }: { shared: SharedForm }) {
  const { form } = state;
  if (!form) return null;
  const keys = new Set(missingFields(form.definition, shownValues(state)));
  const fields = formFields(form.definition).filter(({ key }) => keys.has(key));
  const names = [
    ...fields.map(({ label, type }) =>
      // La certification est un acte du citoyen : l'API la refuse à l'opérateur.
      type === 'confirmation' ? `${label.fr} (à cocher par le citoyen)` : label.fr,
    ),
    ...missingDocuments(form).map(({ label }) => localize(label, 'fr')),
  ];
  if (names.length === 0) return <Notice status="success" title="Tout est rempli" />;
  return (
    <Notice title={`Il manque ${names.length} élément${names.length > 1 ? 's' : ''}`}>
      {names.join(', ')}
    </Notice>
  );
}

function Submission({
  form,
  reload,
  onEdit,
  busy,
}: {
  form: FormView;
  reload: () => void;
  onEdit: () => void;
  busy: boolean;
}) {
  // La même clé à chaque essai : un envoi répété ne dépose pas le dossier deux fois.
  const [submissionKey] = useState(() => crypto.randomUUID());
  const submit = useAction(
    (api) => api.send('POST', `${PATH}/case/submit`, { submissionKey }),
    reload,
  );
  const agreed = form.confirmedAt !== null;
  return (
    <>
      <Notice
        status={agreed ? 'success' : 'warning'}
        title={agreed ? 'Le citoyen a donné son accord' : 'En attente de l’accord du citoyen'}
      >
        {!agreed && 'Il relit le dossier sur la borne et répond lui-même.'}
      </Notice>
      {submit.error && <Notice status="error" title={submit.error.message} />}
      <div className="desk__actions">
        <Button variant="secondary" disabled={busy || submit.busy} onClick={onEdit}>
          Corriger
        </Button>
        <Button icon="send" disabled={!agreed || busy || submit.busy} onClick={() => submit.run()}>
          Transmettre le dossier
        </Button>
      </div>
    </>
  );
}

function Submitted({ form }: { form: FormView }) {
  const [viewing, setViewing] = useState(false);
  return (
    <Card
      title={form.template.name.fr}
      aside={<Chip status="success">{CASE_STATES[form.case.status]}</Chip>}
    >
      <Notice status="success" title="Dossier transmis">
        Numéro à donner au citoyen : <span className="cp-reference">{form.case.reference}</span>
      </Notice>
      <div className="desk__actions">
        <Button variant="secondary" icon="description" onClick={() => setViewing(true)}>
          Voir le récépissé
        </Button>
      </div>
      {viewing && (
        <DocumentViewer
          title="Récépissé"
          path={`${PATH}/receipt`}
          onClose={() => setViewing(false)}
        />
      )}
    </Card>
  );
}
