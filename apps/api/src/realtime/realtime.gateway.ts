import { pingSchema, type PongPayload, WS_EVENTS } from '@citipod/shared';
import { SkipThrottle } from '@nestjs/throttler';
import {
  SubscribeMessage,
  WebSocketGateway,
  WsException,
  type WsResponse,
} from '@nestjs/websockets';
import { Public } from '../auth/public.decorator.js';

/**
 * Ping/pong du socle. Aucune donnée n'y circule : la connexion est anonyme.
 * L'authentification du personnel et des bornes devra précéder tout événement métier.
 */
@WebSocketGateway()
export class RealtimeGateway {
  @Public()
  @SkipThrottle()
  @SubscribeMessage(WS_EVENTS.PING)
  ping(_client: unknown, payload: unknown): WsResponse<PongPayload> {
    const result = pingSchema.safeParse(payload);
    if (!result.success) throw new WsException('Message invalide');
    return {
      event: WS_EVENTS.PONG,
      data: { sentAt: result.data.sentAt, receivedAt: Date.now() },
    };
  }
}
