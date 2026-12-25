import {
  type FieldType,
  type FormDefinition,
  type FormTemplate,
  formTemplateSchema,
  type FormVersion,
  formVersionSchema,
  type LanguageCode,
  savedVersionSchema,
} from '@citipod/shared';
import {
  type ApiClient,
  ApiError,
  Button,
  Card,
  Chip,
  Dialog,
  Notice,
  SelectField,
  useAction,
  useResource,
} from '@citipod/ui';
import { FORM_LABELS, FormPreview } from '@citipod/ui/form';
import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router';
import { FormDialog, LANGUAGE_NAMES, LeaveGuard, Loaded } from './common.js';
import {
  addField,
  addSection,
  BLANK,
  fieldAt,
  move,
  type Place,
  type Problem,
  problemsOf,
  remove,
} from './form-draft.js';
import { FIELD_NAMES, FieldProperties, SectionProperties } from './form-properties.js';
import { dateTime, versionState } from './labels.js';

/** Version sur laquelle on travaille : le brouillon, sinon celle en service. */
const workingVersion = ({ versions }: FormTemplate) =>
  versions.find(({ status }) => status === 'DRAFT') ??
  versions.find(({ status }) => status === 'PUBLISHED');
const stampOf = (version: FormVersion | undefined) =>
  version ? `${version.version} ${version.status} ${version.updatedAt}` : '';

const readTemplate = (api: ApiClient, id: string, signal?: AbortSignal) =>
  api.get(`/v1/forms/${id}`, formTemplateSchema, signal);
const readVersion = (api: ApiClient, id: string, version: number, signal?: AbortSignal) =>
  api.get(`/v1/forms/${id}/versions/${version}`, formVersionSchema, signal);

export function FormEditor() {
  const { id = '' } = useParams();
  const load = useCallback(
    async (api: ApiClient, signal: AbortSignal) => {
      const template = await readTemplate(api, id, signal);
      const working = workingVersion(template);
      return {
        template,
        definition: working
          ? (await readVersion(api, id, working.version, signal)).definition
          : null,
      };
    },
    [id],
  );
  const form = useResource(load);
  return (
    <main className="cp-main desk editor">
      <p>
        <Link to="/formulaires">Tous les formulaires</Link>
      </p>
      <Loaded resource={form} loading="Chargement du formulaire…">
        {({ template, definition }) => (
          <Editor key={id} template={template} loaded={definition} onChange={form.reload} />
        )}
      </Loaded>
    </main>
  );
}

function Editor({
  template,
  loaded,
  onChange,
}: {
  template: FormTemplate;
  loaded: FormDefinition | null;
  onChange: () => void;
}) {
  const { id, versions } = template;
  const [saved, setSaved] = useState(loaded);
  const [definition, setDefinition] = useState(loaded ?? BLANK);
  /** Dernière version connue : si un collègue enregistre entre-temps, elle ne correspond plus. */
  const [working, setWorking] = useState(() => workingVersion(template));
  const [chosen, setChosen] = useState<Place>({ section: 0, field: null });
  const [opened, setOpened] = useState<'preview' | 'versions' | 'publish' | null>(null);

  const problems = problemsOf(definition);
  const dirty = JSON.stringify(definition) !== JSON.stringify(saved ?? BLANK);
  const known = new Set(saved?.sections.flatMap(({ fields }) => fields.map(({ key }) => key)));

  const check = async (api: ApiClient) => {
    if (stampOf(workingVersion(await readTemplate(api, id))) !== stampOf(working))
      throw new ApiError(409, 'Ce formulaire a changé entre-temps : rechargez la page');
  };
  const store = async (api: ApiClient) => {
    const path = `/v1/forms/${id}/draft`;
    setWorking(await api.send('PUT', path, { definition }, savedVersionSchema));
    setSaved(definition);
  };
  const save = useAction(async (api) => {
    await check(api);
    await store(api);
  }, onChange);
  const publish = useAction(async (api) => {
    await check(api);
    if (dirty) await store(api);
    setWorking(await api.send('POST', `/v1/forms/${id}/publish`, undefined, savedVersionSchema));
    setOpened(null);
  }, onChange);

  const place = clamp(definition, chosen);
  const field = fieldAt(definition, place);
  const add = (type: FieldType) => {
    setChosen({
      section: place.section,
      field: definition.sections[place.section]!.fields.length,
    });
    setDefinition(addField(definition, place.section, type));
  };
  const shift = (step: -1 | 1) => {
    const moved = move(definition, place, step);
    if (!moved) return;
    setDefinition(moved.definition);
    setChosen(moved.place);
  };
  const properties = {
    definition,
    place,
    known,
    onChange: setDefinition,
  };

  return (
    <>
      <LeaveGuard dirty={dirty} />
      <div className="desk__head">
        <div>
          <h1>{template.name.fr}</h1>
          <p>{versionState(versions)}</p>
        </div>
        <div className="desk__actions">
          <Button variant="secondary" icon="history" onClick={() => setOpened('versions')}>
            Versions ({versions.length})
          </Button>
          <Button
            variant="secondary"
            icon="visibility"
            disabled={problems.length > 0}
            onClick={() => setOpened('preview')}
          >
            Aperçu
          </Button>
          <Button
            variant="secondary"
            icon="save"
            disabled={save.busy || !dirty || problems.length > 0}
            onClick={() => save.run()}
          >
            Enregistrer le brouillon
          </Button>
          <Button
            icon="publish"
            disabled={problems.length > 0 || (!dirty && working?.status !== 'DRAFT')}
            onClick={() => setOpened('publish')}
          >
            Publier
          </Button>
        </div>
      </div>
      {save.error && <Notice status="error" title={save.error.message} />}
      {problems.length > 0 && (
        <Notice status="warning" title={`À corriger avant d’enregistrer (${problems.length})`}>
          <ul className="editor__problems">
            {problems.map((problem, index) => (
              <li key={index}>
                <button type="button" onClick={() => setChosen(problem.place)}>
                  {placeName(definition, problem)}
                </button>{' '}
                : {problem.message}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <div className="editor__columns">
        <Card title="Ajouter un champ">
          <div className="editor__types">
            {Object.entries(FIELD_NAMES).map(([type, label]) => (
              <Button
                key={type}
                variant="secondary"
                icon="add"
                onClick={() => add(type as FieldType)}
              >
                {label}
              </Button>
            ))}
          </div>
        </Card>
        <Card title="Structure du formulaire">
          <Structure
            definition={definition}
            problems={problems}
            place={place}
            onChoose={setChosen}
          />
          <div className="desk__actions">
            <Button
              variant="secondary"
              icon="add"
              onClick={() => {
                setChosen({ section: definition.sections.length, field: null });
                setDefinition(addSection(definition));
              }}
            >
              Ajouter une section
            </Button>
          </div>
        </Card>
        <Card title={field ? 'Propriétés du champ' : 'Propriétés de la section'}>
          <div className="desk__actions">
            <Button
              variant="secondary"
              icon="arrow_upward"
              disabled={!move(definition, place, -1)}
              onClick={() => shift(-1)}
            >
              Monter
            </Button>
            <Button
              variant="secondary"
              icon="arrow_downward"
              disabled={!move(definition, place, 1)}
              onClick={() => shift(1)}
            >
              Descendre
            </Button>
            <Button
              variant="secondary"
              icon="delete"
              disabled={!field && definition.sections.length === 1}
              onClick={() => setDefinition(remove(definition, place))}
            >
              Supprimer
            </Button>
          </div>
          {field ? (
            <FieldProperties
              // Chaque champ s'ouvre avec ses propres réglages dépliés.
              key={`${place.section}-${place.field}`}
              {...properties}
              field={field}
            />
          ) : (
            <SectionProperties {...properties} />
          )}
        </Card>
      </div>
      {opened === 'preview' && (
        <PreviewDialog title="Aperçu" definition={definition} onClose={() => setOpened(null)} />
      )}
      {opened === 'versions' && (
        <VersionsDialog
          template={template}
          onRestore={(version) => {
            setDefinition(version);
            setChosen({ section: 0, field: null });
            setOpened(null);
          }}
          onClose={() => setOpened(null)}
        />
      )}
      {opened === 'publish' && (
        <FormDialog
          title="Publier cette version ?"
          submit="Publier"
          action={publish}
          onSubmit={() => publish.run()}
          onCancel={() => setOpened(null)}
        >
          <p>
            Elle remplace la version en service pour les prochaines demandes. Les formulaires déjà
            ouverts gardent la leur.
          </p>
        </FormDialog>
      )}
    </>
  );
}

/** Après une suppression, la place choisie peut ne plus exister. */
function clamp({ sections }: FormDefinition, { section, field }: Place): Place {
  const s = Math.min(section, sections.length - 1);
  const count = sections[s]!.fields.length;
  return { section: s, field: field === null || count === 0 ? null : Math.min(field, count - 1) };
}

function placeName(definition: FormDefinition, { place }: Problem): string {
  const field = fieldAt(definition, place);
  if (field) return field.label.fr || `Champ ${field.key}`;
  return definition.sections[place.section]?.title.fr || `Section ${place.section + 1}`;
}

function Structure({
  definition,
  problems,
  place,
  onChoose,
}: {
  definition: FormDefinition;
  problems: readonly Problem[];
  place: Place;
  onChoose: (place: Place) => void;
}) {
  const item = (target: Place, name: string, detail: string) => {
    const wrong = problems.some(
      (problem) => problem.place.section === target.section && problem.place.field === target.field,
    );
    return (
      <button
        type="button"
        className="editor__item"
        aria-pressed={place.section === target.section && place.field === target.field}
        onClick={() => onChoose(target)}
      >
        <span>
          <strong>{name}</strong>
          <span className="desk__note">{detail}</span>
        </span>
        {wrong && <Chip status="warning">À corriger</Chip>}
      </button>
    );
  };
  return (
    <ol className="editor__structure">
      {definition.sections.map((section, s) => (
        <li key={section.key}>
          {item({ section: s, field: null }, section.title.fr || `Section ${s + 1}`, 'Section')}
          <ol>
            {section.fields.map((field, f) => (
              <li key={f}>
                {item(
                  { section: s, field: f },
                  field.label.fr || 'Sans libellé',
                  [
                    FIELD_NAMES[field.type],
                    field.required && 'obligatoire',
                    field.visibleWhen && 'sous condition',
                    field.prefill && 'prérempli',
                    field.key,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                )}
              </li>
            ))}
          </ol>
        </li>
      ))}
    </ol>
  );
}

function PreviewDialog({
  title,
  definition,
  onClose,
}: {
  title: string;
  definition: FormDefinition;
  onClose: () => void;
}) {
  const [language, setLanguage] = useState<LanguageCode>('fr');
  return (
    <Dialog title={title} onCancel={onClose} actions={<Button onClick={onClose}>Fermer</Button>}>
      <SelectField
        label="Langue du citoyen"
        help="Un texte qui n’est pas traduit s’affiche en français."
        value={language}
        onChange={(event) => setLanguage(event.target.value as LanguageCode)}
      >
        {Object.entries(LANGUAGE_NAMES).map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </SelectField>
      <p>Essayez-le : rien n’est enregistré.</p>
      <FormPreview definition={definition} labels={{ ...FORM_LABELS, language }} />
    </Dialog>
  );
}

const VERSION_STATES = {
  DRAFT: { label: 'Brouillon', tone: 'warning' },
  PUBLISHED: { label: 'En service', tone: 'success' },
  ARCHIVED: { label: 'Remplacée', tone: 'neutral' },
} as const;

function VersionsDialog({
  template: { id, versions },
  onRestore,
  onClose,
}: {
  template: FormTemplate;
  onRestore: (definition: FormDefinition) => void;
  onClose: () => void;
}) {
  const [viewed, setViewed] = useState<{ version: number; definition: FormDefinition } | null>(
    null,
  );
  const open = useAction(async (api, version: number, then: (value: FormDefinition) => void) =>
    then((await readVersion(api, id, version)).definition),
  );
  if (viewed)
    return (
      <PreviewDialog
        key={viewed.version}
        title={`Version ${viewed.version}`}
        definition={viewed.definition}
        onClose={() => setViewed(null)}
      />
    );
  return (
    <Dialog title="Versions" onCancel={onClose} actions={<Button onClick={onClose}>Fermer</Button>}>
      <p>
        Reprendre une version la copie dans l’éditeur, à la place de ce qui s’y trouve. Rien ne
        change sur les bornes avant la publication.
      </p>
      {versions.length === 0 && <p>Aucune version enregistrée.</p>}
      <ul className="cp-files">
        {versions.map(({ version, status, publishedAt, updatedAt }) => {
          const { label, tone } = VERSION_STATES[status];
          return (
            <li key={version} data-provided>
              <span>
                <strong>Version {version}</strong>
                {publishedAt
                  ? `Publiée le ${dateTime(publishedAt)}`
                  : `Enregistrée le ${dateTime(updatedAt)}`}
              </span>
              <span className="desk__actions">
                <Chip status={tone}>{label}</Chip>
                <Button
                  variant="secondary"
                  disabled={open.busy}
                  aria-label={`Voir la version ${version}`}
                  onClick={() =>
                    open.run(version, (definition) => setViewed({ version, definition }))
                  }
                >
                  Voir
                </Button>
                <Button
                  variant="secondary"
                  disabled={open.busy}
                  aria-label={`Reprendre la version ${version}`}
                  onClick={() => open.run(version, onRestore)}
                >
                  Reprendre
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {open.error && <Notice status="error" title={open.error.message} />}
    </Dialog>
  );
}
