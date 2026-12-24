import { z } from './zod.js';

/** Configuration des frontends, servie sur /config.json au démarrage du conteneur. */
export const publicConfigSchema = z.object({ apiUrl: z.url() });
export type PublicConfig = z.infer<typeof publicConfigSchema>;

export const authenticatedConfigSchema = publicConfigSchema.extend({
  keycloakUrl: z.url(),
  keycloakRealm: z.string().min(1),
  keycloakClientId: z.string().min(1),
});
export type AuthenticatedConfig = z.infer<typeof authenticatedConfigSchema>;
