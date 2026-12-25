import { z } from './zod.js';

/** Configuration des frontends, servie sur /config.json au démarrage du conteneur. */
export const publicConfigSchema = z.object({ apiUrl: z.url() });
export type PublicConfig = z.infer<typeof publicConfigSchema>;

/** Configuration de la borne : `agentUrl` est le Device Agent de la même machine. */
export const kioskConfigSchema = publicConfigSchema.extend({ agentUrl: z.url() });
export type KioskConfig = z.infer<typeof kioskConfigSchema>;

export const authenticatedConfigSchema = publicConfigSchema.extend({
  keycloakUrl: z.url(),
  keycloakRealm: z.string().min(1),
  keycloakClientId: z.string().min(1),
});
export type AuthenticatedConfig = z.infer<typeof authenticatedConfigSchema>;
