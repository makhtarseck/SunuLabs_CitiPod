import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { Env } from '../config/env.js';

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

/** Réutilise l'identifiant transmis par Nginx s'il est sain, sinon en crée un. */
export function resolveRequestId(header: string | string[] | undefined): string {
  return typeof header === 'string' && REQUEST_ID.test(header) ? header : randomUUID();
}

/** Chemin sans paramètres : ils peuvent contenir des données personnelles. */
export function safePath(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}

/** Journaux JSON. Ni en-tête, ni corps, ni adresse IP : seulement le strict nécessaire. */
export function loggerParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      genReqId: (req: IncomingMessage, res: ServerResponse) => {
        const id = resolveRequestId(req.headers['x-request-id']);
        res.setHeader('X-Request-Id', id);
        return id;
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: safePath(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      // Les sondes Docker toutes les quelques secondes noieraient les journaux.
      autoLogging: { ignore: (req: IncomingMessage) => safePath(req.url).startsWith('/health/') },
    },
  };
}
