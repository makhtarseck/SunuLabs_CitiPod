import { z } from './zod.js';

/** Statuts d'une commande de périphérique (cahier des charges, §4.11). */
export const COMMAND_STATUSES = [
  /** Photo : le citoyen doit accepter avant que la commande existe pour l'agent. */
  'AWAITING_CONSENT',
  'PENDING',
  'RECEIVED',
  'ACCEPTED',
  'RUNNING',
  'COMPLETED',
  'DEVICE_UNAVAILABLE',
  'REFUSED',
  'FAILED',
  'EXPIRED',
] as const;
export type CommandStatus = (typeof COMMAND_STATUSES)[number];

/** Une commande ne revient jamais en arrière : elle ne peut donc pas être exécutée deux fois. */
export const COMMAND_TRANSITIONS: Record<CommandStatus, readonly CommandStatus[]> = {
  AWAITING_CONSENT: ['PENDING', 'REFUSED', 'EXPIRED'],
  PENDING: ['RECEIVED', 'EXPIRED'],
  RECEIVED: ['ACCEPTED', 'REFUSED', 'DEVICE_UNAVAILABLE', 'FAILED', 'EXPIRED'],
  ACCEPTED: ['RUNNING', 'DEVICE_UNAVAILABLE', 'FAILED', 'EXPIRED'],
  RUNNING: ['COMPLETED', 'DEVICE_UNAVAILABLE', 'FAILED', 'EXPIRED'],
  COMPLETED: [],
  DEVICE_UNAVAILABLE: [],
  REFUSED: [],
  FAILED: [],
  EXPIRED: [],
};

export const ACTIVE_COMMAND_STATUSES = COMMAND_STATUSES.filter(
  (status) => COMMAND_TRANSITIONS[status].length > 0,
);

export const canMoveCommand = (from: CommandStatus, to: CommandStatus): boolean =>
  COMMAND_TRANSITIONS[from].includes(to);

/** Pièce à remplir : champ du formulaire, ou justificatif demandé par le service. */
const target = z.strictObject({
  kind: z.enum(['FIELD', 'SUPPORTING']),
  code: z.string().min(1).max(61),
});

const copies = z.number().int().min(1).max(3).default(1);

/**
 * Liste fermée des opérations, avec leurs seuls paramètres possibles. Aucune ne contient de chemin,
 * d'adresse ni de commande système. Le Device Agent a sa propre liste et la contrôle aussi.
 */
export const operationSchema = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('scan'),
    parameters: z.strictObject({
      target,
      color: z.boolean().default(true),
      /** 300 ppp : les petits caractères d’une pièce d’identité doivent rester lisibles. */
      resolution: z.union([z.literal(150), z.literal(200), z.literal(300)]).default(300),
    }),
  }),
  z.strictObject({ operation: z.literal('capture'), parameters: z.strictObject({ target }) }),
  /** Photo d'une pièce, prise par le citoyen à l'écran de la borne. L'agent ne la reçoit jamais. */
  z.strictObject({ operation: z.literal('photograph'), parameters: z.strictObject({ target }) }),
  z.strictObject({
    operation: z.literal('print'),
    parameters: z.discriminatedUnion('document', [
      z.strictObject({ document: z.literal('receipt'), copies }),
      /** Document délivré par l'administration, pendant sa remise. */
      z.strictObject({ document: z.literal('delivered'), attachmentId: z.uuid(), copies }),
    ]),
  }),
]);
export type Operation = z.infer<typeof operationSchema>;
/** Demande envoyée par un écran : les valeurs par défaut sont facultatives. */
export type OperationRequest = z.input<typeof operationSchema>;

export const PERIPHERAL_OPERATIONS: Readonly<Record<string, Operation['operation']>> = {
  SCANNER: 'scan',
  CAMERA: 'capture',
  PRINTER: 'print',
};
