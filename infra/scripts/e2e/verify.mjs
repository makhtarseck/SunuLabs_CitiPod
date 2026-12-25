// Vérifie la pile sans rien y écrire : santé, connexion, rôles, WebSocket.
import {
  agentToken,
  api,
  call,
  check,
  env,
  equal,
  finish,
  login,
  pingPong,
  terminalToken,
} from './lib.mjs';

await check("l'API et ses dépendances répondent", async () => {
  equal((await api('/health/ready')).status, 200, 'statut');
});

for (const [name, url] of [
  ['citizen', env.PUBLIC_CITIZEN_URL],
  ['operator', env.PUBLIC_OPERATOR_URL],
  ['admin', env.PUBLIC_ADMIN_URL],
]) {
  if (!env.RUNNING.split(' ').includes(name)) {
    console.log(`-      ${name} n'est pas démarré : ignoré`);
    continue;
  }
  await check(`${name} est servi, avec la bonne adresse d'API`, async () => {
    equal((await call(`${url}/`)).status, 200, 'page');
    const config = JSON.parse((await call(`${url}/config.json`)).text);
    equal(config.apiUrl, env.PUBLIC_API_URL, 'apiUrl');
    const cors = await call(`${env.PUBLIC_API_URL}/health/live`, { headers: { Origin: url } });
    equal(cors.headers['access-control-allow-origin'], url, 'CORS');
  });
}

await check('sans jeton, une route protégée répond 401', async () => {
  equal((await api('/v1/access/me')).status, 401, 'statut');
});

await check('operator se connecte ; le back-office lui est refusé (403)', async () => {
  const token = await login('operator', env.PUBLIC_OPERATOR_URL);
  equal((await api('/v1/access/operator', token)).status, 204, 'console');
  equal((await api('/v1/access/admin', token)).status, 403, 'back-office');
});

await check('agency_admin accède au back-office, pas à la console', async () => {
  const token = await login('agency_admin', env.PUBLIC_ADMIN_URL);
  equal((await api('/v1/access/admin', token)).status, 204, 'back-office');
  equal((await api('/v1/access/operator', token)).status, 403, 'console');
});

await check('un opérateur mutualisé couvre deux administrations', async () => {
  const token = await login('operator_mutualise', env.PUBLIC_OPERATOR_URL);
  const me = JSON.parse((await api('/v1/access/me', token)).text);
  equal(me.administrationId, null, 'rattachement');
  equal(me.administrationIds.length, 2, 'administrations');
});

await check('agency_admin ne voit que les habilitations de son administration', async () => {
  const count = async (user) => {
    const answer = await api('/v1/access/authorizations', await login(user, env.PUBLIC_ADMIN_URL));
    return new Set(JSON.parse(answer.text).map((item) => item.administrationId)).size;
  };
  equal(await count('super_admin'), 2, 'super_admin');
  equal(await count('agency_admin'), 1, 'agency_admin');
});

let terminal;
await check('une borne est reconnue, et refusée sur les routes du personnel', async () => {
  terminal = await terminalToken(env.DEV_TERMINAL_SECRET);
  equal(JSON.parse((await api('/v1/access/me', terminal)).text).kind, 'terminal', 'identité');
  equal((await api('/v1/access/admin', terminal)).status, 403, 'back-office');
});

await check('l’interface de la borne et son agent n’ont pas les mêmes droits', async () => {
  const agent = await agentToken(env.DEV_TERMINAL_SECRET);
  equal((await api('/v1/terminal/session', agent)).status, 403, 'agent');
  const claim = { method: 'POST', headers: { Authorization: `Bearer ${terminal}` } };
  const answer = await call(`${env.PUBLIC_API_URL}/v1/agent/commands/claim`, claim);
  equal(answer.status, 403, 'interface');
});

await check('une borne avec un mauvais secret est refusée', async () => {
  const refused = await terminalToken('faux').then(
    () => false,
    () => true,
  );
  equal(refused, true, 'refus');
});

await check('ping/pong WebSocket de la borne à travers Nginx', () =>
  pingPong(env.PUBLIC_CITIZEN_URL, terminal),
);
await check('WebSocket refusé sans jeton valide', async () => {
  const reason = await pingPong(env.PUBLIC_CITIZEN_URL, 'faux').then(
    () => 'accepté',
    (error) => error.message,
  );
  equal(reason, 'non autorisé', 'réponse');
});
await check('WebSocket refusé depuis une origine inconnue', async () => {
  const refused = await pingPong('http://pirate.test', terminal).then(
    () => false,
    () => true,
  );
  equal(refused, true, 'refus');
});

finish();
