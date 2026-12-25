import { type Administration, administrationSchema, CONNECTORS, upperCode } from '@citipod/shared';
import { Button, Card, Check, Chip, SelectField, TextField, useAction } from '@citipod/ui';
import { useState } from 'react';
import { byName, changes, codeOf, FormDialog, Loaded, useAll } from './common.js';

const CONNECTOR_NAMES: Record<(typeof CONNECTORS)[number], string> = {
  simulation: 'Simulation (démonstration)',
};
const connectorName = (code: string | null) =>
  code === null ? 'Aucun' : (CONNECTOR_NAMES[code as (typeof CONNECTORS)[number]] ?? code);

/** Administrations de la plateforme. Réservé au super administrateur. */
export function Administrations() {
  const list = useAll('/v1/administrations', administrationSchema);
  const [edited, setEdited] = useState<Administration | 'new' | null>(null);
  return (
    <main className="cp-main desk">
      <div className="desk__head">
        <h1>Administrations</h1>
        <Button icon="add" onClick={() => setEdited('new')}>
          Ajouter une administration
        </Button>
      </div>
      <Loaded resource={list} loading="Chargement des administrations…">
        {(items) => (
          <Card>
            {items.length === 0 && <p>Aucune administration.</p>}
            {items.length > 0 && (
              <div className="cp-table">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Nom</th>
                      <th scope="col">Code</th>
                      <th scope="col">Système connecté</th>
                      <th scope="col">État</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byName(items, ({ name }) => name).map((item) => (
                      <tr key={item.id}>
                        <th scope="row">{item.name}</th>
                        <td className="cp-reference">{item.code}</td>
                        <td>{connectorName(item.connector)}</td>
                        <td>
                          <Chip status={item.isActive ? 'success' : 'neutral'}>
                            {item.isActive ? 'Active' : 'Désactivée'}
                          </Chip>
                        </td>
                        <td>
                          <Button
                            variant="secondary"
                            aria-label={`Modifier ${item.name}`}
                            onClick={() => setEdited(item)}
                          >
                            Modifier
                          </Button>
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
      {edited === 'new' && <Create onDone={() => setEdited(null)} onChange={list.reload} />}
      {edited && edited !== 'new' && (
        <Edit item={edited} onDone={() => setEdited(null)} onChange={list.reload} />
      )}
    </main>
  );
}

interface Closing {
  onDone: () => void;
  onChange: () => void;
}

function Create({ onDone, onChange }: Closing) {
  const [name, setName] = useState('');
  const [typed, setTyped] = useState<string | null>(null);
  const code = typed ?? codeOf(name).toUpperCase();
  const create = useAction(async (api) => {
    await api.send('POST', '/v1/administrations', { code, name: name.trim() });
    onDone();
  }, onChange);
  return (
    <FormDialog
      title="Ajouter une administration"
      submit="Ajouter"
      ready={name.trim() !== '' && upperCode.safeParse(code).success}
      action={create}
      onSubmit={() => create.run()}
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
        label="Code"
        required
        help="Lettres majuscules, chiffres et tirets. Il ne pourra plus changer."
        maxLength={41}
        autoComplete="off"
        value={code}
        onChange={(event) => setTyped(event.target.value.toUpperCase())}
      />
    </FormDialog>
  );
}

function Edit({ item, onDone, onChange }: Closing & { item: Administration }) {
  const [name, setName] = useState(item.name);
  const [connector, setConnector] = useState(item.connector);
  const [isActive, setActive] = useState(item.isActive);
  const changed = changes<Partial<Administration>>(item, {
    name: name.trim(),
    connector,
    isActive,
  });
  const save = useAction(async (api) => {
    await api.send('PATCH', `/v1/administrations/${item.id}`, changed);
    onDone();
  }, onChange);
  return (
    <FormDialog
      title={`Modifier ${item.name}`}
      submit="Enregistrer"
      ready={name.trim() !== '' && Object.keys(changed).length > 0}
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
      <SelectField
        label="Système connecté"
        help="Il reçoit les dossiers déposés. Sans système, ils se traitent dans ce back-office."
        value={connector ?? ''}
        onChange={(event) => setConnector(event.target.value || null)}
      >
        <option value="">Aucun</option>
        {CONNECTORS.map((code) => (
          <option key={code} value={code}>
            {connectorName(code)}
          </option>
        ))}
      </SelectField>
      <Check
        type="checkbox"
        label="Administration active"
        checked={isActive}
        onChange={(event) => setActive(event.target.checked)}
      />
      {item.isActive && !isActive && <p>Ses services ne seront plus proposés sur les bornes.</p>}
    </FormDialog>
  );
}
