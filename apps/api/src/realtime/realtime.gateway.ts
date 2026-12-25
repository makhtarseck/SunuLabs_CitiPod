import { pingSchema, type PongPayload, WS_EVENTS } from '@citipod/shared';
import { Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
  type WsResponse,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { Authenticator } from '../auth/authenticator.service.js';
import { type Principal, socketPrincipal } from '../auth/principal.js';
import { Public } from '../auth/public.decorator.js';
import { TerminalPresence } from './terminal-presence.service.js';

const RATE_WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_WINDOW = 200;
/** Nettement plus court que le délai au-delà duquel une identité est considérée absente. */
const BEAT_MS = 10_000;

export const userRoom = (userId: string) => `user:${userId}`;
export const terminalRoom = (terminalId: string) => `terminal:${terminalId}`;

/** Device Agent d'une borne : seul destinataire des signaux de commande. */
export const agentRoom = (terminalId: string) => `agent:${terminalId}`;

/** Personnel habilité sur un service. */
export const serviceRoom = (serviceId: string) => `service:${serviceId}`;

export function roomOf(principal: Principal): string {
  if (principal.kind === 'staff') return userRoom(principal.userId);
  return principal.kind === 'agent'
    ? agentRoom(principal.terminalId)
    : terminalRoom(principal.terminalId);
}

/** Point d'entrée temps réel. Aucune connexion anonyme : le jeton est vérifié à l'ouverture. */
@WebSocketGateway()
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private timer?: NodeJS.Timeout;

  @WebSocketServer()
  private readonly server!: Server;

  constructor(
    private readonly authenticator: Authenticator,
    private readonly presence: TerminalPresence,
  ) {}

  afterInit(server: Server): void {
    this.timer = setInterval(() => void this.beat(this.connected()), BEAT_MS);
    server.use((socket, next) => {
      const token: unknown = socket.handshake.auth.token;
      if (typeof token !== 'string') return next(new Error('unauthorized'));
      this.authenticator.authenticate(token).then(
        ({ principal, expiresAt }) => {
          Object.assign(socket.data, { principal, expiresAt });
          next();
        },
        // Même réponse dans tous les cas : le client n'apprend pas la cause du refus.
        () => next(new Error('unauthorized')),
      );
    });
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async handleConnection(socket: Socket): Promise<void> {
    const principal = socketPrincipal(socket);
    if (!principal) {
      socket.disconnect(true);
      return;
    }
    this.limitRate(socket);
    // La connexion ne survit pas au jeton : le client se reconnecte avec un jeton neuf.
    const { expiresAt } = socket.data as { expiresAt: number };
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now()));
    socket.once('disconnect', () => clearTimeout(timer));

    await socket.join(roomOf(principal));
    if (principal.kind === 'terminal') {
      await this.updatePresence(principal, 'ONLINE');
      return;
    }
    if (principal.kind === 'agent') {
      await this.beat([principal]);
      return;
    }
    // Signaux sans contenu : une habilitation retirée depuis ne révèle rien.
    await socket.join(principal.serviceIds.map(serviceRoom));
    await this.beat([principal]);
  }

  async handleDisconnect(socket: Socket): Promise<void> {
    const principal = socketPrincipal(socket);
    if (principal?.kind !== 'terminal') return;
    try {
      // Au renouvellement du jeton, la nouvelle connexion peut précéder la fin de l'ancienne.
      const others = await this.server.in(roomOf(principal)).fetchSockets();
      if (others.length === 0) await this.updatePresence(principal, 'OFFLINE');
    } catch {
      this.logger.warn('Présence de la borne non mise à jour');
    }
  }

  /** Prévient des salons, sur toutes les instances de l'API. */
  emit(rooms: string[], event: string, payload: object): void {
    this.server.to(rooms).emit(event, payload);
  }

  /** Coupe toutes les connexions d'une identité, sur toutes les instances de l'API. */
  disconnect(room: string): void {
    this.server.in(room).disconnectSockets(true);
  }

  @Public()
  @SubscribeMessage(WS_EVENTS.PING)
  ping(_client: unknown, payload: unknown): WsResponse<PongPayload> {
    const result = pingSchema.safeParse(payload);
    if (!result.success) throw new WsException('Message invalide');
    return {
      event: WS_EVENTS.PONG,
      data: { sentAt: result.data.sentAt, receivedAt: Date.now() },
    };
  }

  /** Identités connectées à cette instance ; chaque instance signale les siennes. */
  private connected(): Principal[] {
    return [...this.server.sockets.sockets.values()].flatMap(
      (socket) => socketPrincipal(socket) ?? [],
    );
  }

  private async beat(principals: readonly Principal[]): Promise<void> {
    try {
      await this.presence.beat(principals);
    } catch {
      this.logger.warn('Signe de vie non enregistré');
    }
  }

  private limitRate(socket: Socket): void {
    let windowStart = Date.now();
    let count = 0;
    socket.use((_event, next) => {
      const now = Date.now();
      if (now - windowStart > RATE_WINDOW_MS) {
        windowStart = now;
        count = 0;
      }
      count += 1;
      if (count > MAX_MESSAGES_PER_WINDOW) socket.disconnect(true);
      else next();
    });
  }

  private async updatePresence(
    principal: Extract<Principal, { kind: 'terminal' }>,
    status: 'ONLINE' | 'OFFLINE',
  ): Promise<void> {
    try {
      await this.presence.set(principal, status);
    } catch {
      this.logger.warn('Présence de la borne non mise à jour');
    }
  }
}
