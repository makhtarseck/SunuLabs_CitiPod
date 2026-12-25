import {
  type Administration,
  administrationSchema,
  createdSchema,
  formTemplateSchema,
  hasAnyRole,
  localizedText,
  lowerCode,
  type ROUTING_MODES,
  type Service,
  serviceSchema,
} from '@citipod/shared';
import { Button, Card, Check, Chip, Notice, SelectField, TextField, useAction } from '@citipod/ui';
import { useAuth } from '@citipod/ui/auth';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  byName,
  changes,
  codeOf,
  freeCode,
  LeaveGuard,
  Loaded,
  LocalizedField,
  matches,
  SAVED,
  useAll,
} from './common.js';
import { CATEGORY_CODES, categoryName, ROUTING, versionState } from './labels.js';

const MAX_FEE = 10_000_000;
const MAX_DOCUMENTS = 30;

/** Services proposés sur les bornes : la liste, et le service ouvert à côté. */
export function Services() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  const { roles } = useAuth();
  const services = useAll('/v1/services', serviceSchema);
  const administrations = useAll('/v1/administrations', administrationSchema);
  const [text, setText] = useState('');
  const administrationId = params.get('administration') ?? '';
  const nameOf = (value: string) =>
    administrations.data?.find((item) => item.id === value)?.name ?? '';

  return (
    <main className="cp-main desk" data-open={id !== undefined}>
      <div className="desk__head">
        <h1>Services</h1>
        <Link
          className="cp-button cp-button--primary"
          to={{ pathname: '/services/nouveau', search }}
        >
          Ajouter un service
        </Link>
      </div>
      <div className="desk__list">
        <Card>
          <div className="desk__filters">
            <TextField
              label="Chercher un service"
              autoComplete="off"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {hasAnyRole(roles, ['super_admin']) && (
              <SelectField
                label="Administration"
                value={administrationId}
                onChange={(event) =>
                  setParams(event.target.value ? { administration: event.target.value } : {})
                }
              >
                <option value="">Toutes</option>
                {byName(administrations.data ?? [], ({ name }) => name).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SelectField>
            )}
          </div>
        </Card>
        <Loaded resource={services} loading="Chargement des services…">
          {(items) => {
            const shown = byName(items, ({ name }) => name.fr).filter(
              (item) =>
                (!administrationId || item.administrationId === administrationId) &&
                matches(text, item.name.fr, item.name.wo, item.name.en, item.code),
            );
            return (
              <Card>
                {shown.length === 0 ? (
                  <p>Aucun service ici.</p>
                ) : (
                  <div className="cp-table">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Service</th>
                          <th scope="col">Administration</th>
                          <th scope="col">Traitement</th>
                          <th scope="col">État</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((item) => (
                          <tr key={item.id} data-open={item.id === id}>
                            <th scope="row">
                              <Link
                                to={{ pathname: `/services/${item.id}`, search }}
                                aria-current={item.id === id ? 'true' : undefined}
                              >
                                {item.name.fr}
                              </Link>
                              <span className="desk__note">{categoryName(item.category)}</span>
                            </th>
                            <td>{nameOf(item.administrationId)}</td>
                            <td>{ROUTING[item.routingMode]}</td>
                            <td>
                              <Chip status={item.isActive ? 'success' : 'neutral'}>
                                {item.isActive ? 'Proposé' : 'Masqué'}
                              </Chip>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            );
          }}
        </Loaded>
      </div>
      {id && (
        <Loaded resource={services} loading="Chargement du service…">
          {(items) => (
            <Loaded resource={administrations} loading="Chargement des administrations…">
              {(owners) => {
                const service = items.find((item) => item.id === id);
                if (!service && id !== 'nouveau' && !services.loading)
                  return <Notice status="error" title="Service introuvable" />;
                if (!service && id !== 'nouveau')
                  return <p role="status">Chargement du service…</p>;
                return (
                  <Panel
                    key={id}
                    service={service}
                    administrations={owners}
                    onChange={services.reload}
                  />
                );
              }}
            </Loaded>
          )}
        </Loaded>
      )}
    </main>
  );
}

type Draft = Omit<Service, 'id'>;
const contentOf = ({ id: _, ...service }: Service): Draft => service;

const BLANK: Draft = {
  administrationId: '',
  code: '',
  category: CATEGORY_CODES[0]!,
  name: { fr: '' },
  description: null,
  routingMode: 'DEDICATED',
  requiredDocuments: [],
  feeAmount: 0,
  validationRequired: false,
  isActive: false,
};

/** Le code relie une pièce aux dossiers déposés : tiré du libellé à l'ajout, il ne change plus. */
function withCodes(documents: Service['requiredDocuments']): Service['requiredDocuments'] {
  const taken = documents.map(({ code }) => code);
  return documents.map((item) => {
    if (item.code) return item;
    const code = freeCode(`piece-${codeOf(item.label.fr, 40)}`.replace(/-$/, ''), taken);
    taken.push(code);
    return { ...item, code };
  });
}

const text = localizedText();
const longText = localizedText(1_000);

function Panel({
  service,
  administrations,
  onChange,
}: {
  service: Service | undefined;
  administrations: readonly Administration[];
  onChange: () => void;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const search = params.toString();
  const [initial, setInitial] = useState<Draft>(() =>
    service
      ? contentOf(service)
      : {
          ...BLANK,
          administrationId:
            params.get('administration') ??
            (administrations.length === 1 ? administrations[0]!.id : ''),
        },
  );
  const [draft, setDraft] = useState(initial);
  const [typedCode, setTypedCode] = useState<string | null>(null);
  const [fee, setFee] = useState(String(initial.feeAmount));
  const set = (values: Partial<Draft>) => setDraft((previous) => ({ ...previous, ...values }));

  const current: Draft = {
    ...draft,
    code: service?.code ?? typedCode ?? codeOf(draft.name.fr, 60),
    requiredDocuments: withCodes(draft.requiredDocuments),
    feeAmount: /^\d+$/.test(fee) ? Number(fee) : NaN,
  };
  const changed = changes(initial, current);
  const dirty = Object.keys(changed).length > 0 && (service !== undefined || draft.name.fr !== '');
  const { requiredDocuments } = current;
  const ready =
    current.administrationId !== '' &&
    lowerCode.safeParse(current.code).success &&
    text.safeParse(current.name).success &&
    (current.description === null || longText.safeParse(current.description).success) &&
    current.feeAmount <= MAX_FEE &&
    requiredDocuments.every(({ label }) => text.safeParse(label).success);

  const save = useAction(async (api) => {
    if (service) {
      const path = `/v1/services/${service.id}`;
      const saved = contentOf(await api.send('PATCH', path, changed, serviceSchema));
      setInitial(saved);
      setDraft(saved);
      return;
    }
    const { id } = await api.send('POST', '/v1/services', current, createdSchema);
    onChange();
    await navigate({ pathname: `/services/${id}`, search }, SAVED);
  }, onChange);

  return (
    <section className="desk__detail" aria-label="Service ouvert">
      <LeaveGuard dirty={dirty} />
      <div className="desk__actions">
        <Button
          variant="secondary"
          icon="close"
          onClick={() => void navigate({ pathname: '/services', search })}
        >
          Fermer
        </Button>
      </div>
      <Card
        title={service ? service.name.fr : 'Nouveau service'}
        aside={
          service && (
            <Chip status={service.isActive ? 'success' : 'neutral'}>
              {service.isActive ? 'Proposé' : 'Masqué'}
            </Chip>
          )
        }
      >
        <form
          className="desk__form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && dirty) save.run();
          }}
        >
          {service ? (
            <dl className="cp-facts">
              <dt>Administration</dt>
              <dd>{administrations.find(({ id }) => id === service.administrationId)?.name}</dd>
              <dt>Code</dt>
              <dd className="cp-reference">{service.code}</dd>
            </dl>
          ) : (
            <SelectField
              label="Administration"
              required
              value={current.administrationId}
              onChange={(event) => set({ administrationId: event.target.value })}
            >
              <option value="">Choisir</option>
              {byName(administrations, ({ name }) => name).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </SelectField>
          )}
          <LocalizedField
            label="Nom du service"
            required
            value={draft.name}
            onChange={(name) => set({ name: name ?? { fr: '' } })}
          />
          {!service && (
            <TextField
              label="Code"
              required
              help="Lettres minuscules, chiffres et tirets. Il ne pourra plus changer."
              maxLength={61}
              autoComplete="off"
              value={current.code}
              onChange={(event) => setTypedCode(event.target.value.toLowerCase())}
            />
          )}
          <LocalizedField
            label="Description"
            help="Affichée sous le nom, à la borne."
            maxLength={1_000}
            value={draft.description}
            onChange={(description) => set({ description: description ?? null })}
          />
          <SelectField
            label="Famille"
            help="La borne range les services par famille."
            value={draft.category}
            onChange={(event) => set({ category: event.target.value })}
          >
            {[...new Set([...CATEGORY_CODES, initial.category])].map((code) => (
              <option key={code} value={code}>
                {categoryName(code)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Qui répond aux demandes"
            value={draft.routingMode}
            onChange={(event) =>
              set({ routingMode: event.target.value as (typeof ROUTING_MODES)[number] })
            }
          >
            {Object.entries(ROUTING).map(([mode, label]) => (
              <option key={mode} value={mode}>
                {label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Frais administratifs, en FCFA"
            help="Indiqués au citoyen. CitiPod ne les encaisse pas."
            error={current.feeAmount <= MAX_FEE ? undefined : 'Nombre entier, 10 000 000 au plus'}
            inputMode="numeric"
            autoComplete="off"
            value={fee}
            onChange={(event) => setFee(event.target.value.replace(/\s/g, ''))}
          />
          <Documents
            value={draft.requiredDocuments}
            onChange={(list) => set({ requiredDocuments: list })}
          />
          <Check
            type="checkbox"
            label="Un responsable valide chaque dossier avant son traitement"
            checked={draft.validationRequired}
            onChange={(event) => set({ validationRequired: event.target.checked })}
          />
          <Check
            type="checkbox"
            label="Proposer ce service sur les bornes"
            checked={draft.isActive}
            onChange={(event) => set({ isActive: event.target.checked })}
          />
          {save.error && <Notice status="error" title={save.error.message} />}
          <div className="desk__actions">
            <Button type="submit" icon="save" disabled={save.busy || !ready || !dirty}>
              {service ? 'Enregistrer' : 'Créer le service'}
            </Button>
          </div>
        </form>
      </Card>
      {service && <Forms service={service} />}
    </section>
  );
}

function Documents({
  value,
  onChange,
}: {
  value: Service['requiredDocuments'];
  onChange: (value: Service['requiredDocuments']) => void;
}) {
  const replace = (index: number, values: Partial<Service['requiredDocuments'][number]>) =>
    onChange(value.map((item, i) => (i === index ? { ...item, ...values } : item)));
  const add = () => onChange([...value, { code: '', label: { fr: '' }, mandatory: true }]);
  return (
    <section className="desk__form" aria-label="Justificatifs">
      <h3>Justificatifs demandés</h3>
      {value.length === 0 && <p>Aucun.</p>}
      {value.map((item, index) => {
        const name = item.label.fr || `justificatif ${index + 1}`;
        return (
          <div key={item.code || index} className="desk__item">
            <LocalizedField
              label={`Justificatif ${index + 1}`}
              required
              value={item.label}
              onChange={(label) => replace(index, { label: label ?? { fr: '' } })}
            />
            <div className="desk__actions">
              <Check
                type="checkbox"
                label="Obligatoire"
                checked={item.mandatory}
                onChange={(event) => replace(index, { mandatory: event.target.checked })}
              />
              <Button
                variant="secondary"
                icon="delete"
                aria-label={`Retirer ${name}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                Retirer
              </Button>
            </div>
          </div>
        );
      })}
      {value.length < MAX_DOCUMENTS && (
        <div className="desk__actions">
          <Button variant="secondary" icon="add" onClick={add}>
            Ajouter un justificatif
          </Button>
        </div>
      )}
    </section>
  );
}

/** Sans formulaire en service, l'opérateur n'a rien à faire remplir. */
function Forms({ service: { id, isActive } }: { service: Service }) {
  const forms = useAll(`/v1/forms`, formTemplateSchema);
  return (
    <Card title="Formulaires">
      <Loaded resource={forms} loading="Chargement des formulaires…">
        {(all) => {
          const items = all.filter(({ serviceId }) => serviceId === id);
          const ready = items.some(({ versions }) =>
            versions.some(({ status }) => status === 'PUBLISHED'),
          );
          return (
            <>
              {isActive && !ready && (
                <Notice status="warning" title="Aucun formulaire en service">
                  Le citoyen peut choisir ce service, mais l’opérateur n’aura rien à faire remplir.
                </Notice>
              )}
              {items.map((form) => (
                <p key={form.id}>
                  <Link to={`/formulaires/${form.id}`}>{form.name.fr}</Link>
                  <span className="desk__note">{versionState(form.versions)}</span>
                </p>
              ))}
              <p>
                <Link to={`/formulaires?service=${id}`}>
                  {items.length === 0 ? 'Créer un formulaire' : 'Tous les formulaires du service'}
                </Link>
              </p>
            </>
          );
        }}
      </Loaded>
    </Card>
  );
}
