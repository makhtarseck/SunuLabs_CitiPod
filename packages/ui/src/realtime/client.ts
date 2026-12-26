import {
  commandChangedSchema,
  formChangedSchema,
  queueChangedSchema,
  sessionChangedSchema,
  terminalChangedSchema,
  WS_EVENTS,
} from '@citipod/shared';
import { io, type Socket } from 'socket.io-client';
import type { z } from 'zod';
import type { TokenSource } from '../api/client.js';

const SIGNALS = {
  [WS_EVENTS.SESSION_CHANGED]: sessionChangedSchema,
  [WS_EVENTS.QUEUE_CHANGED]: queueChangedSchema,
  [WS_EVENTS.FORM_CHANGED]: formChangedSchema,
  [WS_EVENTS.COMMAND_CHANGED]: commandChangedSchema,
  [WS_EVENTS.TERMINAL_CHANGED]: terminalChangedSchema,
} as const;

export type SignalName = keyof typeof SIGNALS;
export type SignalPayload<N extends SignalName> = z.infer<(typeof SIGNALS)[N]>;

export type ConnectionState = 'connecting' | 'online' | 'offline';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/**
 * Connexion temps réel, tenue tant que l'écran est ouvert.
 *
 * L'API coupe la connexion quand le jeton expire et refuse un jeton périmé. Dans ces deux cas
 * Socket.IO n'essaie plus : les nouvelles tentatives, avec un jeton neuf, se font donc ici.
 */
export class RealtimeClient {
  private socket: Socket | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private current: ConnectionState = 'connecting';
  private readonly stateListeners = new Set<() => void>();
  private readonly handlers = new Map<SignalName, Set<(payload: never) => void>>();

  constructor(
    private readonly url: string,
    private readonly getToken: TokenSource,
  ) {}

  get state(): ConnectionState {
    return this.current;
  }

  start(): void {
    if (this.socket) return;
    const socket = io(this.url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      autoConnect: false,
      auth: (send) => {
        // Sans jeton, la connexion est refusée puis retentée plus tard, comme pour une panne.
        this.getToken().then(
          (token) => send({ token }),
          () => send({}),
        );
      },
    });
    this.socket = socket;
    socket.on('connect', () => {
      this.failures = 0;
      this.moveTo('online');
    });
    socket.on('connect_error', () => this.reconnectLater(socket));
    socket.on('disconnect', () => this.reconnectLater(socket));
    for (const name of Object.keys(SIGNALS) as SignalName[])
      socket.on(name, (payload: unknown) => this.dispatch(name, payload));
    this.moveTo('connecting');
    socket.connect();
  }

  stop(): void {
    clearTimeout(this.retry);
    const { socket } = this;
    this.socket = null;
    socket?.disconnect();
  }

  onState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  on<N extends SignalName>(name: N, handler: (payload: SignalPayload<N>) => void): () => void {
    const handlers = this.handlers.get(name) ?? new Set();
    this.handlers.set(name, handlers);
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  private dispatch(name: SignalName, payload: unknown): void {
    const result = SIGNALS[name].safeParse(payload);
    if (!result.success) return;
    for (const handler of this.handlers.get(name) ?? []) handler(result.data as never);
  }

  private reconnectLater(socket: Socket): void {
    // Arrêt demandé, ou ancienne connexion remplacée.
    if (this.socket !== socket) return;
    this.moveTo('offline');
    const longest = Math.min(FIRST_RETRY_MS * 2 ** this.failures, MAX_RETRY_MS);
    this.failures += 1;
    clearTimeout(this.retry);
    // Délai variable : après une panne, toutes les bornes ne reviennent pas au même instant.
    this.retry = setTimeout(() => socket.connect(), longest * (0.5 + Math.random() / 2));
  }

  private moveTo(state: ConnectionState): void {
    if (this.current === state) return;
    this.current = state;
    for (const listener of this.stateListeners) listener();
  }
}
