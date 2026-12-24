import type { IncomingMessage } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server, ServerOptions } from 'socket.io';
import { ENV, type Env } from '../config/env.js';
import { RedisService } from '../database/redis.service.js';

/** CORS ne protège pas les WebSockets : l'origine est vérifiée à la poignée de main. */
export function isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
  // Pas d'en-tête Origin : client hors navigateur (Device Agent, tests).
  return origin === undefined || allowed.includes(origin);
}

/** Diffuse les événements Socket.IO entre plusieurs instances de l'API. */
export class RedisIoAdapter extends IoAdapter {
  constructor(private readonly app: INestApplication) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const env = this.app.get<Env>(ENV);
    const redis = this.app.get(RedisService);
    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: env.CORS_ORIGINS },
      maxHttpBufferSize: 100_000,
      allowRequest: (
        request: IncomingMessage,
        decide: (error: string | null, allowed: boolean) => void,
      ) => decide(null, isOriginAllowed(request.headers.origin, env.CORS_ORIGINS)),
    } as ServerOptions) as Server;
    server.adapter(createAdapter(redis.createClient(), redis.createClient()));
    return server;
  }
}
