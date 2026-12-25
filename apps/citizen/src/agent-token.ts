import type { TokenSource } from '@citipod/ui';
import { z } from 'zod';

const tokenSchema = z.object({ accessToken: z.string().min(1), expiresAt: z.number() });
/** Marge pour que le jeton soit encore valable à son arrivée. */
const MARGIN_MS = 30_000;

/**
 * Jeton de la borne, demandé au Device Agent installé sur la même machine. Il reste en mémoire :
 * le secret de la borne, lui, ne quitte jamais l'agent.
 */
export function agentToken(agentUrl: string): TokenSource {
  let known: z.infer<typeof tokenSchema> | undefined;
  let pending: Promise<string> | undefined;

  async function request(): Promise<string> {
    const response = await fetch(`${agentUrl}/v1/token`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`Agent de la borne : HTTP ${response.status}`);
    known = tokenSchema.parse(await response.json());
    return known.accessToken;
  }

  return async () => {
    if (known && known.expiresAt - Date.now() > MARGIN_MS) return known.accessToken;
    // Plusieurs appels simultanés partagent la même demande.
    pending ??= request().finally(() => (pending = undefined));
    return pending;
  };
}
