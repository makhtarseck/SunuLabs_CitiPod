import { z } from './zod.js';

/** Noms des événements Socket.IO échangés entre le backend et ses clients. */
export const WS_EVENTS = {
  PING: 'ping',
  PONG: 'pong',
} as const;

export const pingSchema = z.strictObject({ sentAt: z.number().int().nonnegative() });
export type PingPayload = z.infer<typeof pingSchema>;

export const pongSchema = z.strictObject({
  sentAt: z.number().int().nonnegative(),
  receivedAt: z.number().int().nonnegative(),
});
export type PongPayload = z.infer<typeof pongSchema>;
