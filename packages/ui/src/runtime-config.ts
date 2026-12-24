import type { z } from 'zod';

/** Charge et valide la configuration fournie par le conteneur au démarrage. */
export async function loadRuntimeConfig<T>(schema: z.ZodType<T>): Promise<T> {
  const response = await fetch('/config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Configuration indisponible (HTTP ${response.status})`);
  return schema.parse(await response.json());
}
