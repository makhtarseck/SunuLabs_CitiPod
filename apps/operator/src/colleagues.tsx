import { catalogSchema, type Colleague, colleaguesSchema, type SessionView } from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Dialog,
  Notice,
  SelectField,
  useAction,
  useResource,
} from '@citipod/ui';
import { useState } from 'react';
import { LANGUAGES } from './labels.js';

const loadColleagues = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/operator/session/colleagues', colleaguesSchema, signal);
const loadCatalog = (api: ApiClient, signal: AbortSignal) =>
  api.get('/v1/catalog/services', catalogSchema, signal);

interface Props {
  onClose: () => void;
  onChange: () => void;
}

/** Fait entrer un collègue dans l'appel, sans quitter la session. */
export function InviteDialog({ onClose, onChange }: Props) {
  const invite = useAction(async (api: ApiClient, operatorId: string) => {
    await api.send('PUT', '/v1/operator/session/guest', { operatorId });
    onClose();
  }, onChange);
  return (
    <Dialog title="Inviter un collègue" onCancel={onClose} actions={<Cancel onClick={onClose} />}>
      <p>Il rejoint l’appel avec vous et le citoyen. Vous gardez la session.</p>
      {invite.error && <Notice status="error" title={invite.error.message} />}
      <ColleagueList busy={invite.busy} action="Inviter" onPick={({ id }) => invite.run(id)} />
    </Dialog>
  );
}

/** Confie la session à un collègue du même service, ou à la file d'un autre service. */
export function TransferDialog({ session, onClose, onChange }: Props & { session: SessionView }) {
  const [serviceId, setServiceId] = useState('');
  const { data: services } = useResource(loadCatalog);
  const others = services?.filter(({ id }) => id !== session.service?.id);
  const transfer = useAction(
    async (api: ApiClient, target: { operatorId: string } | { serviceId: string }) => {
      await api.send('POST', '/v1/operator/session/transfer', target);
      onClose();
    },
    onChange,
  );
  return (
    <Dialog title="Transférer la session" onCancel={onClose} actions={<Cancel onClick={onClose} />}>
      <p>Vous quittez l’appel. Le citoyen passe avant les nouvelles demandes.</p>
      {transfer.error && <Notice status="error" title={transfer.error.message} />}
      <h3>À un collègue disponible</h3>
      <ColleagueList
        busy={transfer.busy}
        action="Transférer"
        onlyTakers
        onPick={({ id }) => transfer.run({ operatorId: id })}
      />
      <h3>À un autre service</h3>
      {others?.length === 0 ? (
        <p>Aucun autre service ne vous est accessible.</p>
      ) : (
        <div className="transfer">
          <SelectField
            label="Service"
            value={serviceId}
            onChange={(event) => setServiceId(event.target.value)}
          >
            <option value="">Choisir un service</option>
            {others?.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <Button
            icon="swap_horiz"
            disabled={!serviceId || transfer.busy}
            onClick={() => transfer.run({ serviceId })}
          >
            Mettre dans cette file
          </Button>
        </div>
      )}
    </Dialog>
  );
}

const Cancel = ({ onClick }: { onClick: () => void }) => (
  <Button variant="secondary" onClick={onClick}>
    Annuler
  </Button>
);

function ColleagueList({
  action,
  busy,
  onlyTakers = false,
  onPick,
}: {
  action: string;
  busy: boolean;
  /** Seulement ceux qui peuvent reprendre la session, selon la règle du service. */
  onlyTakers?: boolean;
  onPick: (colleague: Colleague) => void;
}) {
  const { data, error } = useResource(loadColleagues);
  if (error) return <Notice status="error" title="Collègues non chargés" />;
  if (!data) return <p role="status">Chargement…</p>;
  const list = data.filter((item) => item.canTakeOver || !onlyTakers);
  if (list.length === 0)
    return (
      <p>
        {onlyTakers
          ? 'Aucun collègue disponible ne peut reprendre ce service.'
          : 'Aucun collègue n’est disponible.'}
      </p>
    );
  return (
    <ul className="waiting">
      {list.map((item) => (
        <li key={item.id}>
          <div>
            <strong>{item.displayName}</strong>
            <span>{item.languages.map((code) => LANGUAGES[code] ?? code).join(', ')}</span>
          </div>
          <Button variant="secondary" disabled={busy} onClick={() => onPick(item)}>
            {action}
          </Button>
        </li>
      ))}
    </ul>
  );
}
