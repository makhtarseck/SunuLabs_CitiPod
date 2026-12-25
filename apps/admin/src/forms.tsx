import {
  createdSchema,
  formTemplateSchema,
  type LocalizedText,
  localizedText,
  lowerCode,
  type Service,
  serviceSchema,
} from '@citipod/shared';
import { Button, Card, SelectField, TextField, useAction } from '@citipod/ui';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { byName, codeOf, FormDialog, Loaded, LocalizedField, matches, useAll } from './common.js';
import { versionState } from './labels.js';

/** Formulaires, par service. */
export function Forms() {
  const [params, setParams] = useSearchParams();
  const serviceId = params.get('service') ?? '';
  const forms = useAll('/v1/forms', formTemplateSchema);
  const services = useAll('/v1/services', serviceSchema);
  const [text, setText] = useState('');
  const [creating, setCreating] = useState(false);
  const nameOf = (id: string) => services.data?.find((item) => item.id === id)?.name.fr ?? '';
  return (
    <main className="cp-main desk">
      <div className="desk__head">
        <h1>Formulaires</h1>
        <Button icon="add" disabled={!services.data?.length} onClick={() => setCreating(true)}>
          Nouveau formulaire
        </Button>
      </div>
      <Card>
        <div className="desk__filters">
          <TextField
            label="Chercher un formulaire"
            autoComplete="off"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <SelectField
            label="Service"
            value={serviceId}
            onChange={(event) =>
              setParams(event.target.value ? { service: event.target.value } : {})
            }
          >
            <option value="">Tous</option>
            {byName(services.data ?? [], ({ name }) => name.fr).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name.fr}
              </option>
            ))}
          </SelectField>
        </div>
      </Card>
      <Loaded resource={forms} loading="Chargement des formulaires…">
        {(items) => {
          const shown = byName(items, ({ name }) => name.fr).filter(
            (item) =>
              (!serviceId || item.serviceId === serviceId) &&
              matches(text, item.name.fr, item.name.wo, item.name.en, item.code),
          );
          return (
            <Card>
              {shown.length === 0 ? (
                <p>Aucun formulaire ici.</p>
              ) : (
                <div className="cp-table">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Formulaire</th>
                        <th scope="col">Service</th>
                        <th scope="col">Versions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((item) => (
                        <tr key={item.id}>
                          <th scope="row">
                            <Link to={`/formulaires/${item.id}`}>{item.name.fr}</Link>
                          </th>
                          <td>{nameOf(item.serviceId)}</td>
                          <td>{versionState(item.versions)}</td>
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
      {creating && (
        <CreateDialog
          services={services.data ?? []}
          serviceId={serviceId}
          onDone={() => setCreating(false)}
        />
      )}
    </main>
  );
}

const nameSchema = localizedText();

function CreateDialog({
  services,
  serviceId,
  onDone,
}: {
  services: readonly Service[];
  serviceId: string;
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const [chosen, setChosen] = useState(serviceId || (services.length === 1 ? services[0]!.id : ''));
  const [name, setName] = useState<LocalizedText>({ fr: '' });
  const [typed, setTyped] = useState<string | null>(null);
  const code = typed ?? codeOf(name.fr, 60);
  const create = useAction(async (api) => {
    const body = { serviceId: chosen, code, name };
    const { id } = await api.send('POST', '/v1/forms', body, createdSchema);
    await navigate(`/formulaires/${id}`);
  });
  return (
    <FormDialog
      title="Nouveau formulaire"
      submit="Créer le formulaire"
      ready={
        chosen !== '' && nameSchema.safeParse(name).success && lowerCode.safeParse(code).success
      }
      action={create}
      onSubmit={() => create.run()}
      onCancel={onDone}
    >
      <SelectField
        label="Service"
        required
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
      >
        <option value="">Choisir</option>
        {byName(services, (item) => item.name.fr).map((item) => (
          <option key={item.id} value={item.id}>
            {item.name.fr}
          </option>
        ))}
      </SelectField>
      <LocalizedField
        label="Nom du formulaire"
        help="Il ne pourra plus changer."
        required
        value={name}
        onChange={(value) => setName(value ?? { fr: '' })}
      />
      <TextField
        label="Code"
        required
        help="Lettres minuscules, chiffres et tirets. Il ne pourra plus changer."
        maxLength={61}
        autoComplete="off"
        value={code}
        onChange={(event) => setTyped(event.target.value.toLowerCase())}
      />
    </FormDialog>
  );
}
