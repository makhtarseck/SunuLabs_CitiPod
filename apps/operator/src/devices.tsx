import {
  ACTIVE_COMMAND_STATUSES,
  type CommandView,
  commandsSchema,
  type OperationRequest,
  peripheralsSchema,
} from '@citipod/shared';
import {
  type ApiClient,
  Button,
  Card,
  Chip,
  Icon,
  Notice,
  SelectField,
  useAction,
  useInterval,
  useResource,
} from '@citipod/ui';
import { useState } from 'react';
import { COMMANDS, DEVICE_ERRORS, DEVICES, WAITING_FOR } from './labels.js';

const PATH = '/v1/operator/session';
const SIGNALS = ['command.changed'] as const;
/** L'état d'un périphérique n'est pas signalé : il se relit. */
const REFRESH_MS = 10_000;

const loadPeripherals = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/peripherals`, peripheralsSchema, signal);
const loadCommands = (api: ApiClient, signal: AbortSignal) =>
  api.get(`${PATH}/commands`, commandsSchema, signal);

const isRunning = ({ status }: CommandView) => ACTIVE_COMMAND_STATUSES.includes(status);

/** Périphériques de la borne en communication, et ce qui leur a été demandé. */
export function useDevices() {
  const peripherals = useResource(loadPeripherals);
  const commands = useResource(loadCommands, SIGNALS);
  useInterval(peripherals.reload, REFRESH_MS);
  // Une commande peut expirer sans que la borne réponde.
  useInterval(commands.reload, REFRESH_MS);

  const usable = (operation: OperationRequest['operation']) =>
    peripherals.data?.peripherals.find(
      (item) => item.operation === operation && item.status === 'READY',
    );
  return {
    peripherals: peripherals.data,
    /** De la plus récente à la plus ancienne. */
    commands: commands.data ?? [],
    /** Le périphérique répond et n'est pas déjà occupé. */
    ready: (operation: OperationRequest['operation']) =>
      // La photo d'une pièce est prise par l'écran de la borne, sans l'agent.
      (operation === 'photograph' || usable(operation) !== undefined) &&
      !commands.data?.some((item) => item.operation === operation && isRunning(item)),
    start: (api: ApiClient, request: OperationRequest) =>
      api.send('POST', `${PATH}/commands`, {
        peripheralId: usable(request.operation)?.id,
        request,
      }),
    reload: commands.reload,
  };
}
export type Devices = ReturnType<typeof useDevices>;

export function DeviceCard({ devices: { peripherals } }: { devices: Devices }) {
  if (!peripherals) return null;
  const { agentConnected } = peripherals;
  // Un appareil remplacé reste déclaré, indisponible : celui qui répond suffit.
  const shown = peripherals.peripherals.filter(
    ({ type, status }, _, all) =>
      type in DEVICES &&
      (status !== 'UNAVAILABLE' ||
        !all.some((other) => other.type === type && other.status !== 'UNAVAILABLE')),
  );
  return (
    <Card
      title="Périphériques"
      aside={
        <Chip status={agentConnected ? 'success' : 'warning'}>
          {agentConnected ? 'Connectés' : 'Sans réponse'}
        </Chip>
      }
    >
      {shown.length === 0 && <p>Cette borne n’a déclaré aucun périphérique.</p>}
      <ul className="devices">
        {shown.map(({ id, type, status }) => {
          const { name, icon } = DEVICES[type]!;
          const ready = status === 'READY';
          return (
            <li key={id} data-ready={ready}>
              <Icon name={icon} />
              <strong>{name}</strong>
              {ready ? 'Prêt' : status === 'ERROR' ? 'En panne' : 'Indisponible'}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Où en est une demande. Une acquisition réussie se voit déjà dans les pièces. */
export function CommandNotice({ command }: { command: CommandView | undefined }) {
  if (!command) return null;
  const { operation, status, errorCode } = command;
  if (isRunning(command) && operation === 'photograph')
    return (
      <Notice title="Photo demandée au citoyen">
        Guidez-le : la pièce à plat dans le cadre, côté photo, sans reflet. Il a cinq minutes. Son
        image disparaît de l’appel pendant ce temps, vous l’entendez toujours.
      </Notice>
    );
  if (isRunning(command))
    return (
      <Notice title={COMMANDS[status]}>
        {status === 'AWAITING_CONSENT'
          ? 'Il répond lui-même sur la borne, dans les deux minutes.'
          : WAITING_FOR[operation]}
      </Notice>
    );
  if (status === 'COMPLETED')
    return operation === 'print' ? (
      <Notice status="success" title="Imprimé">
        Demandez au citoyen de prendre ses feuilles.
      </Notice>
    ) : null;
  return (
    <Notice
      status="warning"
      title={
        errorCode === 'CITIZEN_REFUSED'
          ? 'Le citoyen a refusé la photo'
          : (DEVICE_ERRORS[errorCode ?? ''] ?? COMMANDS[status])
      }
    />
  );
}

/** Impression sur la borne, avec le nombre d'exemplaires. */
export function Print({
  devices,
  label,
  document,
  attachmentId,
}: {
  devices: Devices;
  label: string;
  document: 'receipt' | 'delivered';
  attachmentId?: string;
}) {
  const [copies, setCopies] = useState(1);
  const print = useAction(devices.start, devices.reload);
  const last = devices.commands.find(
    ({ operation, parameters }) =>
      operation === 'print' &&
      parameters.document === document &&
      parameters.attachmentId === attachmentId,
  );
  return (
    <>
      <div className="desk__actions">
        <SelectField
          label="Exemplaires"
          value={copies}
          onChange={(event) => setCopies(Number(event.target.value))}
        >
          {[1, 2, 3].map((count) => (
            <option key={count}>{count}</option>
          ))}
        </SelectField>
        <Button
          icon="print"
          disabled={print.busy || !devices.ready('print')}
          onClick={() =>
            print.run({
              operation: 'print',
              parameters: attachmentId
                ? { document: 'delivered', attachmentId, copies }
                : { document: 'receipt', copies },
            })
          }
        >
          {label}
        </Button>
      </div>
      <CommandNotice command={last} />
      {print.error && <Notice status="error" title={print.error.message} />}
    </>
  );
}
