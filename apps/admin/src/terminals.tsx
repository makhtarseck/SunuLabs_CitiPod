import {
  type Center,
  centerSchema,
  createdTerminalSchema,
  hasAnyRole,
  PERIPHERAL_TYPES,
  type Terminal,
  terminalCredentialsSchema,
  terminalSchema,
  upperCode,
} from '@citipod/shared';
import {
  Button,
  Card,
  Chip,
  Notice,
  SelectField,
  type Status,
  TextField,
  useAction,
  useInterval,
  useNow,
} from '@citipod/ui';
import { useAuth } from '@citipod/ui/auth';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { byName, changes, codeOf, FormDialog, Loaded, SecretDialog, useAll } from './common.js';
import { dateTime } from './labels.js';

const REFRESH_MS = 15_000;
/** Large : l'horloge du poste peut être décalée de celle du serveur. */
const AGENT_SILENCE_MS = 60_000;

const PERIPHERALS: Record<(typeof PERIPHERAL_TYPES)[number], string> = {
  SCANNER: 'Scanner',
  PRINTER: 'Imprimante',
  CAMERA: 'Caméra',
  CARD_READER: 'Lecteur de carte',
  FINGERPRINT_READER: 'Lecteur d’empreinte',
};
/** Hors du premier périmètre : pas de biométrie. */
const ADDABLE = PERIPHERAL_TYPES.filter((type) => type !== 'FINGERPRINT_READER');

function stateOf({ isActive, status, lastSeenAt }: Terminal): { label: string; tone: Status } {
  if (!isActive) return { label: 'Désactivée', tone: 'neutral' };
  if (status === 'MAINTENANCE') return { label: 'En maintenance', tone: 'warning' };
  if (status === 'ONLINE') return { label: 'En ligne', tone: 'success' };
  return lastSeenAt
    ? { label: 'Hors ligne', tone: 'error' }
    : { label: 'Jamais connectée', tone: 'neutral' };
}

const CREATIONS = { center: 'Nouveau centre', terminal: 'Enregistrer une borne' } as const;
interface Credentials {
  clientId: string;
  clientSecret: string;
}

/** Centres d'accueil et bornes installées. */
export function Terminals() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  const { roles } = useAuth();
  const platform = hasAnyRole(roles, ['super_admin']);
  const centers = useAll('/v1/centers', centerSchema);
  const terminals = useAll('/v1/terminals', terminalSchema);
  useInterval(terminals.reload, REFRESH_MS);
  const [asked, setAsked] = useState<keyof typeof CREATIONS | Center | null>(null);
  const [secret, setSecret] = useState<Credentials | null>(null);
  const centerId = params.get('centre') ?? '';
  const done = () => setAsked(null);

  return (
    <main className="cp-main desk" data-open={id !== undefined}>
      <div className="desk__head">
        <h1>Centres et bornes</h1>
        {platform && (
          <div className="desk__actions">
            <Button variant="secondary" icon="location_city" onClick={() => setAsked('center')}>
              {CREATIONS.center}
            </Button>
            <Button
              icon="add"
              disabled={!centers.data?.length}
              onClick={() => setAsked('terminal')}
            >
              {CREATIONS.terminal}
            </Button>
          </div>
        )}
      </div>
      <div className="desk__list">
        <Loaded resource={centers} loading="Chargement des centres…">
          {(places) => (
            <Loaded resource={terminals} loading="Chargement des bornes…">
              {(machines) => (
                <>
                  <ul className="desk__centers" aria-label="Centres">
                    {byName(places, ({ name }) => name).map((center) => {
                      const own = machines.filter((item) => item.centerId === center.id);
                      const online = own.filter(
                        (item) => item.isActive && item.status === 'ONLINE',
                      );
                      const chosen = center.id === centerId;
                      return (
                        <li key={center.id} data-open={chosen}>
                          <strong>{center.name}</strong>
                          <span className="desk__note">
                            {[center.city, center.code].filter(Boolean).join(' · ')}
                          </span>
                          <span>
                            {online.length} en ligne sur {own.length}
                          </span>
                          <span className="desk__actions">
                            <Button
                              variant="secondary"
                              aria-pressed={chosen}
                              aria-label={chosen ? undefined : `Ses bornes : ${center.name}`}
                              onClick={() => setParams(chosen ? {} : { centre: center.id })}
                            >
                              {chosen ? 'Toutes les bornes' : 'Ses bornes'}
                            </Button>
                            {platform && (
                              <Button
                                variant="secondary"
                                aria-label={`Modifier ${center.name}`}
                                onClick={() => setAsked(center)}
                              >
                                Modifier
                              </Button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {places.length === 0 && <p>Aucun centre pour le moment.</p>}
                  <Inventory
                    centers={places}
                    terminals={machines.filter((item) => !centerId || item.centerId === centerId)}
                    openId={id}
                    search={search}
                  />
                </>
              )}
            </Loaded>
          )}
        </Loaded>
      </div>
      {id && (
        <section className="desk__detail" aria-label="Borne ouverte">
          <div className="desk__actions">
            <Button
              variant="secondary"
              icon="close"
              onClick={() => void navigate({ pathname: '/bornes', search })}
            >
              Fermer
            </Button>
          </div>
          <Loaded resource={terminals} loading="Chargement de la borne…">
            {(machines) => {
              const terminal = machines.find((item) => item.id === id);
              if (!terminal) return <Notice status="error" title="Borne introuvable" />;
              return (
                <Machine
                  key={id}
                  terminal={terminal}
                  center={centers.data?.find((item) => item.id === terminal.centerId)}
                  onSecret={setSecret}
                  onChange={terminals.reload}
                />
              );
            }}
          </Loaded>
        </section>
      )}
      {asked !== null && asked !== 'terminal' && (
        <CenterDialog
          center={asked === 'center' ? undefined : asked}
          onDone={done}
          onChange={centers.reload}
        />
      )}
      {asked === 'terminal' && (
        <TerminalDialog
          centers={centers.data ?? []}
          centerId={centerId}
          onSecret={setSecret}
          onDone={done}
          onChange={terminals.reload}
        />
      )}
      {secret && (
        <SecretDialog
          title="Identifiants de la borne"
          values={{ Identifiant: secret.clientId, Secret: secret.clientSecret }}
          onClose={() => setSecret(null)}
        >
          <p>
            Remettez-les à l’installateur par un moyen sûr. En cas de perte, renouvelez le secret
            depuis la page de la borne.
          </p>
        </SecretDialog>
      )}
    </main>
  );
}

function Inventory({
  centers,
  terminals,
  openId,
  search,
}: {
  centers: readonly Center[];
  terminals: readonly Terminal[];
  openId: string | undefined;
  search: string;
}) {
  return (
    <Card title={`Bornes (${terminals.length})`}>
      {terminals.length === 0 ? (
        <p>Aucune borne ici.</p>
      ) : (
        <div className="cp-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Borne</th>
                <th scope="col">Centre</th>
                <th scope="col">Périphériques</th>
                <th scope="col">État</th>
              </tr>
            </thead>
            <tbody>
              {byName(terminals, ({ code }) => code).map((item) => {
                const { label, tone } = stateOf(item);
                const failing = item.peripherals.filter(({ status }) => status !== 'READY').length;
                return (
                  <tr key={item.id} data-open={item.id === openId}>
                    <th scope="row">
                      <Link
                        className="cp-reference"
                        to={{ pathname: `/bornes/${item.id}`, search }}
                        aria-current={item.id === openId ? 'true' : undefined}
                      >
                        {item.code}
                      </Link>
                    </th>
                    <td>{centers.find(({ id }) => id === item.centerId)?.name}</td>
                    <td>
                      {item.peripherals.length}
                      {failing > 0 && (
                        <span className="desk__note" data-failed>
                          dont {failing} indisponible{failing > 1 && 's'}
                        </span>
                      )}
                    </td>
                    <td>
                      <Chip status={tone}>{label}</Chip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const CONFIRMATIONS = {
  deactivate: {
    title: 'Désactiver cette borne ?',
    hint: 'Elle est déconnectée aussitôt, même pendant une session, et ne peut plus se connecter.',
    submit: 'Désactiver',
  },
  rotate: {
    title: 'Renouveler le secret ?',
    hint: 'L’ancien secret cesse aussitôt de fonctionner : la borne reste hors service jusqu’à l’installation du nouveau.',
    submit: 'Renouveler',
  },
  maintenance: {
    title: 'Mettre cette borne en maintenance ?',
    hint: 'Elle n’accepte plus de nouvelle session tant que la maintenance n’est pas terminée.',
    submit: 'Mettre en maintenance',
  },
} as const;

function Machine({
  terminal,
  center,
  onSecret,
  onChange,
}: {
  terminal: Terminal;
  center: Center | undefined;
  onSecret: (credentials: Credentials) => void;
  onChange: () => void;
}) {
  const { roles } = useAuth();
  const platform = hasAnyRole(roles, ['super_admin']);
  const maintains = hasAnyRole(roles, ['super_admin', 'technician']);
  const [asked, setAsked] = useState<keyof typeof CONFIRMATIONS | null>(null);
  const path = `/v1/terminals/${terminal.id}`;
  const { label, tone } = stateOf(terminal);

  const confirmed = useAction(async (api, action: keyof typeof CONFIRMATIONS) => {
    if (action === 'deactivate') await api.send('PUT', `${path}/activation`, { isActive: false });
    if (action === 'maintenance') await api.send('PUT', `${path}/maintenance`, { enabled: true });
    if (action === 'rotate')
      onSecret(
        await api.send('POST', `${path}/rotate-secret`, undefined, terminalCredentialsSchema),
      );
    setAsked(null);
  }, onChange);
  const restore = useAction(
    (api, action: 'activation' | 'maintenance') =>
      api.send(
        'PUT',
        `${path}/${action}`,
        action === 'activation' ? { isActive: true } : { enabled: false },
      ),
    onChange,
  );

  return (
    <>
      <Card title={terminal.code} aside={<Chip status={tone}>{label}</Chip>}>
        <dl className="cp-facts">
          <dt>Centre</dt>
          <dd>{center?.name}</dd>
          <dt>Vue pour la dernière fois</dt>
          <dd>{terminal.lastSeenAt ? dateTime(terminal.lastSeenAt) : 'Jamais'}</dd>
          <dt>Agent des périphériques</dt>
          <dd>{terminal.agentVersion ? `Version ${terminal.agentVersion}` : 'Pas encore vu'}</dd>
        </dl>
        {restore.error && <Notice status="error" title={restore.error.message} />}
        <div className="desk__actions">
          {maintains &&
            terminal.isActive &&
            (terminal.status === 'MAINTENANCE' ? (
              <Button disabled={restore.busy} onClick={() => restore.run('maintenance')}>
                Terminer la maintenance
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setAsked('maintenance')}>
                Mettre en maintenance
              </Button>
            ))}
          {platform && (
            <Button variant="secondary" icon="key" onClick={() => setAsked('rotate')}>
              Renouveler le secret
            </Button>
          )}
          {platform &&
            (terminal.isActive ? (
              <Button variant="danger" onClick={() => setAsked('deactivate')}>
                Désactiver
              </Button>
            ) : (
              <Button disabled={restore.busy} onClick={() => restore.run('activation')}>
                Réactiver
              </Button>
            ))}
        </div>
      </Card>
      <Peripherals terminal={terminal} editable={maintains} onChange={onChange} />
      {asked && (
        <FormDialog
          {...CONFIRMATIONS[asked]}
          danger={asked !== 'maintenance'}
          action={confirmed}
          onSubmit={() => confirmed.run(asked)}
          onCancel={() => setAsked(null)}
        >
          <p>{CONFIRMATIONS[asked].hint}</p>
        </FormDialog>
      )}
    </>
  );
}

const PERIPHERAL_STATES = {
  READY: { label: 'Prêt', tone: 'success' },
  UNAVAILABLE: { label: 'Indisponible', tone: 'warning' },
  ERROR: { label: 'En panne', tone: 'error' },
} as const;

function Peripherals({
  terminal: { id, agentSeenAt, peripherals },
  editable,
  onChange,
}: {
  terminal: Terminal;
  editable: boolean;
  onChange: () => void;
}) {
  const now = useNow();
  // Sans agent, le dernier état connu ne vaut plus rien.
  const connected = agentSeenAt !== null && now - Date.parse(agentSeenAt) < AGENT_SILENCE_MS;
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<Terminal['peripherals'][number] | null>(null);
  const remove = useAction(async (api, peripheralId: string) => {
    await api.send('DELETE', `/v1/terminals/${id}/peripherals/${peripheralId}`);
    setRemoved(null);
  }, onChange);
  return (
    <Card title="Périphériques">
      {!connected && (
        <Notice title="L’agent de la borne ne répond pas">
          L’état des périphériques n’est pas connu.
        </Notice>
      )}
      {peripherals.length === 0 && <p>Aucun : ils apparaissent quand l’agent les détecte.</p>}
      <ul className="cp-files">
        {peripherals.map((item) => {
          const { label, tone } = PERIPHERAL_STATES[item.status];
          return (
            <li key={item.id} data-provided={connected && item.status === 'READY'}>
              <span>
                <strong>{item.label}</strong>
                {PERIPHERALS[item.type]}
              </span>
              <span className="desk__actions">
                {connected && <Chip status={tone}>{label}</Chip>}
                {editable && (
                  <Button
                    variant="secondary"
                    aria-label={`Retirer ${item.label}`}
                    onClick={() => setRemoved(item)}
                  >
                    Retirer
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {editable && (
        <div className="desk__actions">
          <Button variant="secondary" icon="add" onClick={() => setAdding(true)}>
            Ajouter un périphérique
          </Button>
        </div>
      )}
      {adding && <PeripheralDialog id={id} onDone={() => setAdding(false)} onChange={onChange} />}
      {removed && (
        <FormDialog
          title={`Retirer ${removed.label} ?`}
          submit="Retirer"
          danger
          action={remove}
          onSubmit={() => remove.run(removed.id)}
          onCancel={() => setRemoved(null)}
        >
          <p>S’il est toujours branché, l’agent de la borne le signalera de nouveau.</p>
        </FormDialog>
      )}
    </Card>
  );
}

interface Closing {
  onDone: () => void;
  onChange: () => void;
}

function PeripheralDialog({ id, onDone, onChange }: Closing & { id: string }) {
  const [type, setType] = useState<(typeof PERIPHERAL_TYPES)[number]>('SCANNER');
  const [label, setLabel] = useState('');
  const add = useAction(async (api) => {
    await api.send('POST', `/v1/terminals/${id}/peripherals`, { type, label: label.trim() });
    onDone();
  }, onChange);
  return (
    <FormDialog
      title="Ajouter un périphérique"
      submit="Ajouter"
      ready={label.trim() !== ''}
      action={add}
      onSubmit={() => add.run()}
      onCancel={onDone}
    >
      <SelectField
        label="Type"
        value={type}
        onChange={(event) => setType(event.target.value as typeof type)}
      >
        {ADDABLE.map((value) => (
          <option key={value} value={value}>
            {PERIPHERALS[value]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Nom"
        required
        help="Exactement le nom que l’agent de la borne lui donne."
        maxLength={200}
        autoComplete="off"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
      />
    </FormDialog>
  );
}

function CenterDialog({ center, onDone, onChange }: Closing & { center: Center | undefined }) {
  const [name, setName] = useState(center?.name ?? '');
  const [city, setCity] = useState(center?.city ?? '');
  const [typed, setTyped] = useState<string | null>(null);
  const code = center?.code ?? typed ?? codeOf(name).toUpperCase();
  const values = { name: name.trim(), city: city.trim() };
  const changed = center ? changes({ name: center.name, city: center.city ?? '' }, values) : values;
  const save = useAction(async (api) => {
    if (center) await api.send('PATCH', `/v1/centers/${center.id}`, changed);
    else await api.send('POST', '/v1/centers', { code, ...values });
    onDone();
  }, onChange);
  return (
    <FormDialog
      title={center ? `Modifier ${center.name}` : CREATIONS.center}
      submit={center ? 'Enregistrer' : 'Créer le centre'}
      ready={
        values.name !== '' &&
        values.city !== '' &&
        upperCode.safeParse(code).success &&
        Object.keys(changed).length > 0
      }
      action={save}
      onSubmit={() => save.run()}
      onCancel={onDone}
    >
      <TextField
        label="Nom"
        required
        maxLength={200}
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label="Ville"
        required
        maxLength={200}
        autoComplete="off"
        value={city}
        onChange={(event) => setCity(event.target.value)}
      />
      {!center && (
        <TextField
          label="Code"
          required
          help="Lettres majuscules, chiffres et tirets. Il ne pourra plus changer."
          maxLength={41}
          autoComplete="off"
          value={code}
          onChange={(event) => setTyped(event.target.value.toUpperCase())}
        />
      )}
    </FormDialog>
  );
}

function TerminalDialog({
  centers,
  centerId,
  onSecret,
  onDone,
  onChange,
}: Closing & {
  centers: readonly Center[];
  centerId: string;
  onSecret: (credentials: Credentials) => void;
}) {
  const [code, setCode] = useState('');
  const [chosen, setChosen] = useState(centerId || (centers.length === 1 ? centers[0]!.id : ''));
  const create = useAction(async (api) => {
    const body = { code, centerId: chosen };
    const { credentials } = await api.send('POST', '/v1/terminals', body, createdTerminalSchema);
    onDone();
    onSecret(credentials);
  }, onChange);
  return (
    <FormDialog
      title={CREATIONS.terminal}
      submit="Enregistrer la borne"
      ready={chosen !== '' && upperCode.safeParse(code).success}
      action={create}
      onSubmit={() => create.run()}
      onCancel={onDone}
    >
      <SelectField
        label="Centre"
        required
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
      >
        <option value="">Choisir</option>
        {byName(centers, ({ name }) => name).map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Code de la borne"
        required
        help="Par exemple BARGNY-01. Lettres majuscules, chiffres et tirets. Il ne pourra plus changer."
        maxLength={41}
        autoComplete="off"
        value={code}
        onChange={(event) => setCode(event.target.value.toUpperCase())}
      />
    </FormDialog>
  );
}
