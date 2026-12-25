import {
  type Administration,
  administrationSchema,
  authorizationsSchema,
  createdStaffSchema,
  hasAnyRole,
  LANGUAGE_CODES,
  type LanguageCode,
  type Role,
  ROLES,
  type Service,
  serviceSchema,
  type Staff,
  type StaffDetail,
  staffDetailSchema,
  staffSchema,
  temporaryPasswordSchema,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Check,
  Chip,
  FieldGroup,
  Notice,
  SelectField,
  TextField,
  useAction,
  useResource,
} from '@citipod/ui';
import { useAuth } from '@citipod/ui/auth';
import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  byName,
  changes,
  codeOf,
  FormDialog,
  LANGUAGE_NAMES,
  LeaveGuard,
  Loaded,
  matches,
  SecretDialog,
  useAll,
  useMe,
} from './common.js';
import { ROLE_NAMES } from './labels.js';

/** Rôles qu'un administrateur d'agence peut donner. L'API applique la même règle. */
const AGENCY_ROLES: readonly Role[] = ['operator', 'supervisor'];
/** Rôles qui répondent aux demandes, sur les services où ils sont habilités. */
const ANSWERING: readonly Role[] = ['operator', 'supervisor'];

function useGrantable(): readonly Role[] {
  const { roles } = useAuth();
  return hasAnyRole(roles, ['super_admin']) ? ROLES : AGENCY_ROLES;
}

/** Rattachement exigé par le rôle. Null si tout est cohérent. */
function attachmentProblem(roles: readonly Role[], administrationId: string | null) {
  if (roles.includes('agency_admin') && !administrationId)
    return 'Un administrateur d’agence doit être rattaché à une administration';
  if (roles.includes('super_admin') && administrationId)
    return 'Un super administrateur n’est rattaché à aucune administration';
  return null;
}

const STATES = { '': 'Tous', actifs: 'Actifs', suspendus: 'Suspendus' } as const;

interface Secret {
  username: string;
  password: string;
}

/** Comptes du personnel : la liste, et le compte ouvert à côté. */
export function StaffAccounts() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  const { roles } = useAuth();
  const platform = hasAnyRole(roles, ['super_admin']);
  const staff = useAll('/v1/staff', staffSchema);
  const administrations = useAll('/v1/administrations', administrationSchema);
  const [text, setText] = useState('');
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<Secret | null>(null);
  const state = params.get('etat') ?? '';
  const nameOf = (value: string | null) =>
    value === null
      ? 'Aucune'
      : (administrations.data?.find((item) => item.id === value)?.name ?? '');
  const shown = (items: readonly Staff[]) =>
    byName(items, ({ displayName }) => displayName).filter(
      (item) =>
        (state === '' || item.isActive === (state === 'actifs')) &&
        matches(text, item.displayName, nameOf(item.administrationId)),
    );

  return (
    <main className="cp-main desk" data-open={id !== undefined}>
      <div className="desk__head">
        <h1>Comptes</h1>
        <Button icon="person_add" onClick={() => setCreating(true)}>
          Créer un compte
        </Button>
      </div>
      <div className="desk__list">
        <Card>
          <div className="desk__filters">
            <TextField
              label="Chercher un nom ou une administration"
              autoComplete="off"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <div className="desk__tabs" role="group" aria-label="Afficher">
            {Object.entries(STATES).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={value === state}
                onClick={() => setParams(value ? { etat: value } : {})}
              >
                {label}
              </button>
            ))}
          </div>
        </Card>
        <Loaded resource={staff} loading="Chargement des comptes…">
          {(items) => (
            <Card>
              {shown(items).length === 0 ? (
                <p>Aucun compte ici.</p>
              ) : (
                <div className="cp-table">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Nom</th>
                        <th scope="col">Administration</th>
                        <th scope="col">Langues</th>
                        <th scope="col">État</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown(items).map((item) => (
                        <tr key={item.id} data-open={item.id === id}>
                          <th scope="row">
                            <Link
                              to={{ pathname: `/comptes/${item.id}`, search }}
                              aria-current={item.id === id ? 'true' : undefined}
                            >
                              {item.displayName}
                            </Link>
                          </th>
                          <td>{nameOf(item.administrationId)}</td>
                          <td>{item.languages.map((code) => LANGUAGE_NAMES[code]).join(', ')}</td>
                          <td>
                            <Chip status={item.isActive ? 'success' : 'error'}>
                              {item.isActive ? 'Actif' : 'Suspendu'}
                            </Chip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </Loaded>
      </div>
      {id && (
        <Account
          key={id}
          id={id}
          administrationOf={nameOf}
          onSecret={setSecret}
          onChange={staff.reload}
        />
      )}
      {creating && (
        <CreateDialog
          administrations={platform ? (administrations.data ?? []) : null}
          onSecret={setSecret}
          onDone={() => setCreating(false)}
          onChange={staff.reload}
        />
      )}
      {secret && (
        <SecretDialog
          title="Accès au compte"
          values={{ Identifiant: secret.username, 'Mot de passe provisoire': secret.password }}
          onClose={() => setSecret(null)}
        >
          <p>
            Remettez-les à la personne par un moyen sûr. Elle choisira son mot de passe à la
            première connexion.
          </p>
        </SecretDialog>
      )}
    </main>
  );
}

function RolesField({
  value,
  allowed,
  error,
  onChange,
}: {
  value: readonly Role[];
  allowed: readonly Role[];
  error?: string | undefined;
  onChange: (value: Role[]) => void;
}) {
  return (
    <FieldGroup label="Rôles" required error={error}>
      <div className="desk__checks">
        {ROLES.filter((role) => allowed.includes(role) || value.includes(role)).map((role) => (
          <Check
            key={role}
            type="checkbox"
            label={ROLE_NAMES[role]}
            disabled={!allowed.includes(role)}
            checked={value.includes(role)}
            // L'ordre reste celui de la liste : seul un vrai changement compte.
            onChange={(event) =>
              onChange(
                ROLES.filter((item) =>
                  item === role ? event.target.checked : value.includes(item),
                ),
              )
            }
          />
        ))}
      </div>
    </FieldGroup>
  );
}

function LanguagesField({
  value,
  disabled = false,
  onChange,
}: {
  value: readonly LanguageCode[];
  disabled?: boolean;
  onChange: (value: LanguageCode[]) => void;
}) {
  return (
    <FieldGroup label="Langues parlées" help="Un citoyen est mis en relation dans sa langue.">
      <div className="desk__checks">
        {LANGUAGE_CODES.map((code) => (
          <Check
            key={code}
            type="checkbox"
            label={LANGUAGE_NAMES[code]}
            disabled={disabled}
            checked={value.includes(code)}
            onChange={(event) =>
              onChange(
                LANGUAGE_CODES.filter((item) =>
                  item === code ? event.target.checked : value.includes(item),
                ),
              )
            }
          />
        ))}
      </div>
    </FieldGroup>
  );
}

/** Règle de l'API pour un identifiant de connexion. */
const USERNAME = /^[a-z][a-z0-9._-]{2,40}$/;
/** Contrôle léger, pour les fautes de frappe : l'API vérifie vraiment. */
const EMAIL = /^\S+@\S+\.\S+$/;

function CreateDialog({
  administrations,
  onSecret,
  onDone,
  onChange,
}: {
  /** Null pour un administrateur d'agence : le compte est rattaché à la sienne. */
  administrations: readonly Administration[] | null;
  onSecret: (secret: Secret) => void;
  onDone: () => void;
  onChange: () => void;
}) {
  const allowed = useGrantable();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [typed, setTyped] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [roles, setRoles] = useState<Role[]>(['operator']);
  const [languages, setLanguages] = useState<LanguageCode[]>(['fr']);
  const [administrationId, setAdministration] = useState<string | null>(null);
  const username =
    typed ??
    [firstName, lastName]
      .map((part) => codeOf(part, 19))
      .filter(Boolean)
      .join('.');
  const problem = administrations && attachmentProblem(roles, administrationId);
  const create = useAction(async (api) => {
    const body = {
      username,
      email: email.trim(),
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      roles,
      languages,
      administrationId,
    };
    const created = await api.send('POST', '/v1/staff', body, createdStaffSchema);
    onDone();
    onSecret({ username: created.username, password: created.temporaryPassword });
  }, onChange);
  return (
    <FormDialog
      title="Créer un compte"
      submit="Créer le compte"
      ready={
        firstName.trim() !== '' &&
        lastName.trim() !== '' &&
        USERNAME.test(username) &&
        EMAIL.test(email.trim()) &&
        roles.length > 0 &&
        !problem
      }
      action={create}
      onSubmit={() => create.run()}
      onCancel={onDone}
    >
      <div className="cp-form__grid">
        <TextField
          label="Prénom"
          required
          maxLength={80}
          autoComplete="off"
          value={firstName}
          onChange={(event) => setFirstName(event.target.value)}
        />
        <TextField
          label="Nom"
          required
          maxLength={80}
          autoComplete="off"
          value={lastName}
          onChange={(event) => setLastName(event.target.value)}
        />
        <TextField
          label="Identifiant de connexion"
          required
          help="Minuscules, chiffres, point et tiret. Il ne pourra plus changer."
          maxLength={41}
          autoComplete="off"
          value={username}
          onChange={(event) => setTyped(event.target.value.toLowerCase())}
        />
        <TextField
          label="Adresse e-mail"
          required
          type="email"
          maxLength={200}
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      {administrations && (
        <SelectField
          label="Administration"
          value={administrationId ?? ''}
          onChange={(event) => setAdministration(event.target.value || null)}
        >
          <option value="">Aucune : mutualisé, ou plateforme</option>
          {byName(administrations, ({ name }) => name).map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </SelectField>
      )}
      <RolesField
        value={roles}
        allowed={allowed}
        error={problem ?? undefined}
        onChange={setRoles}
      />
      <LanguagesField value={languages} onChange={setLanguages} />
    </FormDialog>
  );
}

function Account({
  id,
  administrationOf,
  onSecret,
  onChange,
}: {
  id: string;
  administrationOf: (id: string | null) => string;
  onSecret: (secret: Secret) => void;
  onChange: () => void;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const load = useCallback(
    (api: ApiClient, signal: AbortSignal) => api.get(`/v1/staff/${id}`, staffDetailSchema, signal),
    [id],
  );
  const account = useResource(load);
  const me = useMe();
  return (
    <section className="desk__detail" aria-label="Compte ouvert">
      <div className="desk__actions">
        <Button
          variant="secondary"
          icon="close"
          onClick={() => void navigate({ pathname: '/comptes', search: params.toString() })}
        >
          Fermer
        </Button>
      </div>
      <Loaded resource={account} loading="Chargement du compte…">
        {(user) => (
          <Loaded resource={me} loading="Chargement du compte…">
            {({ userId }) => (
              <>
                <Profile
                  user={user}
                  self={userId === id}
                  administration={administrationOf(user.administrationId)}
                  onSecret={onSecret}
                  onChange={() => {
                    account.reload();
                    onChange();
                  }}
                />
                {hasAnyRole(user.roles, ANSWERING) && <Authorizations user={user} />}
              </>
            )}
          </Loaded>
        )}
      </Loaded>
    </section>
  );
}

const editable = ({ displayName, roles, languages }: StaffDetail) => ({
  displayName,
  roles: ROLES.filter((role) => roles.includes(role)),
  languages: LANGUAGE_CODES.filter((code) => languages.includes(code)),
});

function Profile({
  user,
  self,
  administration,
  onSecret,
  onChange,
}: {
  user: StaffDetail;
  /** Personne ne change ses propres droits. */
  self: boolean;
  administration: string;
  onSecret: (secret: Secret) => void;
  onChange: () => void;
}) {
  const allowed = useGrantable();
  const [initial, setInitial] = useState(() => editable(user));
  const [draft, setDraft] = useState(initial);
  const [asked, setAsked] = useState<'suspend' | 'reset' | null>(null);
  const path = `/v1/staff/${user.id}`;
  // Un compte plus puissant que ceux qu'on peut créer se consulte seulement.
  const managed = user.roles.every((role) => allowed.includes(role));
  const changed = changes(initial, { ...draft, displayName: draft.displayName.trim() });
  const dirty = Object.keys(changed).length > 0;
  const problem = attachmentProblem(draft.roles, user.administrationId);

  const save = useAction(async (api) => {
    await api.send('PATCH', path, changed);
    setInitial({ ...initial, ...changed });
    setDraft({ ...initial, ...changed });
  }, onChange);
  const reactivate = useAction((api) => api.send('PATCH', path, { isActive: true }), onChange);
  const suspend = useAction(async (api) => {
    await api.send('PATCH', path, { isActive: false });
    setAsked(null);
  }, onChange);
  const reset = useAction(async (api) => {
    const { temporaryPassword: password } = await api.send(
      'POST',
      `${path}/reset-password`,
      undefined,
      temporaryPasswordSchema,
    );
    setAsked(null);
    onSecret({ username: user.username, password });
  });

  return (
    <Card
      title={user.displayName}
      aside={
        <Chip status={user.isActive ? 'success' : 'error'}>
          {user.isActive ? 'Actif' : 'Suspendu'}
        </Chip>
      }
    >
      <LeaveGuard dirty={dirty} />
      <dl className="cp-facts">
        <dt>Identifiant</dt>
        <dd>{user.username}</dd>
        <dt>E-mail</dt>
        <dd>{user.email ?? '–'}</dd>
        <dt>Administration</dt>
        <dd>{administration}</dd>
      </dl>
      {!managed && !self && (
        <Notice title="Compte géré par la plateforme">
          Seul un super administrateur peut le modifier.
        </Notice>
      )}
      {self && <Notice title="C’est votre compte">Un collègue doit modifier vos droits.</Notice>}
      <form
        className="desk__form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty) save.run();
        }}
      >
        <TextField
          label="Nom affiché"
          required
          maxLength={200}
          autoComplete="off"
          disabled={!managed}
          value={draft.displayName}
          onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
        />
        <RolesField
          value={draft.roles}
          allowed={managed && !self ? allowed : []}
          error={problem ?? undefined}
          onChange={(roles) => setDraft({ ...draft, roles })}
        />
        <LanguagesField
          value={draft.languages}
          disabled={!managed}
          onChange={(languages) => setDraft({ ...draft, languages })}
        />
        {changed.roles && <p>Un changement de rôle déconnecte la personne.</p>}
        {(save.error ?? reactivate.error) && (
          <Notice status="error" title={(save.error ?? reactivate.error)!.message} />
        )}
        {managed && (
          <div className="desk__actions">
            <Button
              type="submit"
              icon="save"
              disabled={
                save.busy ||
                !dirty ||
                !draft.displayName.trim() ||
                draft.roles.length === 0 ||
                problem !== null
              }
            >
              Enregistrer
            </Button>
            {!self && (
              <>
                <Button variant="secondary" icon="key" onClick={() => setAsked('reset')}>
                  Nouveau mot de passe
                </Button>
                {user.isActive ? (
                  <Button variant="danger" onClick={() => setAsked('suspend')}>
                    Suspendre
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={reactivate.busy}
                    onClick={() => reactivate.run()}
                  >
                    Réactiver
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </form>
      {asked === 'suspend' && (
        <FormDialog
          title={`Suspendre ${user.displayName} ?`}
          submit="Suspendre"
          danger
          action={suspend}
          onSubmit={() => suspend.run()}
          onCancel={() => setAsked(null)}
        >
          <p>La personne est déconnectée aussitôt, même pendant un appel.</p>
        </FormDialog>
      )}
      {asked === 'reset' && (
        <FormDialog
          title={`Donner un nouveau mot de passe à ${user.displayName} ?`}
          submit="Créer un mot de passe provisoire"
          action={reset}
          onSubmit={() => reset.run()}
          onCancel={() => setAsked(null)}
        >
          <p>L’ancien mot de passe cesse de fonctionner et la personne est déconnectée.</p>
        </FormDialog>
      )}
    </Card>
  );
}

/** Un service dédié ne passe ses demandes qu'au personnel de son administration. */
const receives = ({ administrationId }: StaffDetail, service: Service) =>
  service.routingMode === 'SHARED' || service.administrationId === administrationId;

/** Services auxquels la personne peut répondre. */
function Authorizations({ user }: { user: StaffDetail }) {
  const load = useCallback(
    (api: ApiClient, signal: AbortSignal) =>
      api.get(`/v1/access/authorizations?userId=${user.id}`, authorizationsSchema, signal),
    [user.id],
  );
  const granted = useResource(load);
  const services = useAll('/v1/services', serviceSchema);
  const [chosen, setChosen] = useState('');
  const grant = useAction(async (api, serviceId: string) => {
    await api.send('POST', '/v1/access/authorizations', { userId: user.id, serviceId });
    setChosen('');
  }, granted.reload);
  const revoke = useAction(
    (api, id: string) => api.send('DELETE', `/v1/access/authorizations/${id}`),
    granted.reload,
  );
  const error = grant.error ?? revoke.error;
  return (
    <Card title="Habilitations">
      <Loaded resource={services} loading="Chargement des services…">
        {(all) => (
          <Loaded resource={granted} loading="Chargement des habilitations…">
            {(list) => {
              const possible = all.filter(
                (service) =>
                  receives(user, service) &&
                  !list.some(({ serviceId }) => serviceId === service.id),
              );
              return (
                <>
                  {list.length === 0 && <p>Aucune : la personne ne reçoit aucune demande.</p>}
                  <ul className="cp-files">
                    {list.map(({ id, serviceId }) => {
                      const service = all.find((item) => item.id === serviceId);
                      const name = service?.name.fr ?? serviceId;
                      const useful = !service || receives(user, service);
                      return (
                        <li key={id} data-provided={useful}>
                          <span>
                            <strong>{name}</strong>
                            {!useful &&
                              'Sans effet : ce service est réservé au personnel de son administration'}
                          </span>
                          <Button
                            variant="secondary"
                            disabled={revoke.busy}
                            aria-label={`Retirer l’habilitation ${name}`}
                            onClick={() => revoke.run(id)}
                          >
                            Retirer
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  {possible.length > 0 && (
                    <div className="desk__search">
                      <SelectField
                        label="Ajouter un service"
                        value={chosen}
                        onChange={(event) => setChosen(event.target.value)}
                      >
                        <option value="">Choisir</option>
                        {byName(possible, ({ name }) => name.fr).map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name.fr}
                          </option>
                        ))}
                      </SelectField>
                      <Button disabled={grant.busy || !chosen} onClick={() => grant.run(chosen)}>
                        Habiliter
                      </Button>
                    </div>
                  )}
                  {error && <Notice status="error" title={error.message} />}
                </>
              );
            }}
          </Loaded>
        )}
      </Loaded>
    </Card>
  );
}
