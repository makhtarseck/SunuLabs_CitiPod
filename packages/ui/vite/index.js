import react from '@vitejs/plugin-react';
import { defaultClientConditions } from 'vite';

const RUNTIME_VARIABLES = {
  apiUrl: 'API_URL',
  agentUrl: 'AGENT_URL',
  keycloakUrl: 'KEYCLOAK_URL',
  keycloakRealm: 'KEYCLOAK_REALM',
  keycloakClientId: 'KEYCLOAK_CLIENT_ID',
};

/**
 * En développement, sert /config.json depuis l'environnement du conteneur.
 * En production, ce fichier est généré par l'entrypoint Nginx : aucune URL n'est figée au build.
 */
function runtimeConfigPlugin() {
  return {
    name: 'citipod-runtime-config',
    configureServer(server) {
      server.middlewares.use('/config.json', (_req, res) => {
        const config = Object.fromEntries(
          Object.entries(RUNTIME_VARIABLES).map(([name, variable]) => [
            name,
            process.env[variable],
          ]),
        );
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(config));
      });
    },
  };
}

/** Configuration Vite et Vitest commune aux trois applications. */
export const appConfig = {
  plugins: [react(), runtimeConfigPlugin()],
  // Lit les sources de @citipod/shared, sans build préalable : le rechargement à chaud les couvre.
  resolve: { conditions: ['citipod-source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['citipod-source', 'module', 'node', 'development'] } },
  server: {
    host: '0.0.0.0',
    port: 8080,
    strictPort: true,
    allowedHosts: [`.${process.env.BASE_DOMAIN ?? 'localhost'}`],
  },
  build: { sourcemap: false },
  test: { environment: 'jsdom', globals: true },
};
