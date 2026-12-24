/**
 * En développement, sert /config.json depuis l'environnement du conteneur.
 * En production, ce fichier est généré par l'entrypoint Nginx : aucune URL n'est figée au build.
 */
export function runtimeConfigPlugin(keys) {
  return {
    name: 'citipod-runtime-config',
    configureServer(server) {
      server.middlewares.use('/config.json', (_req, res) => {
        const config = Object.fromEntries(
          Object.entries(keys).map(([name, variable]) => [name, process.env[variable]]),
        );
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(config));
      });
    },
  };
}
