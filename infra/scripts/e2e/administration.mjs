// Scénario B2 : administration, service, personnel et borne, avec le vrai Keycloak.
import {
  api,
  call,
  check,
  env,
  equal,
  finish,
  login,
  pingPong,
  send,
  terminalToken,
} from './lib.mjs';

const id = Date.now().toString(36);
const root = await login('super_admin', env.PUBLIC_ADMIN_URL);
let administration;
let service;

await check('super_admin crée une administration et un service', async () => {
  const body = { code: `E2E-${id.toUpperCase()}`, name: 'Administration e2e' };
  administration = await send('POST', '/v1/administrations', root, 201, body);
  await send('POST', '/v1/administrations', root, 409, body);
  service = await send('POST', '/v1/services', root, 201, {
    administrationId: administration.id,
    code: `service-${id}`,
    category: 'test',
    name: { fr: `Démarche ${id}` },
    isActive: true,
  });
});

await check('une entrée invalide est refusée, sans répéter la valeur', async () => {
  const answer = await call(`${env.PUBLIC_API_URL}/v1/administrations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${root}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'valeur-secrete', name: 'x' }),
  });
  equal(answer.status, 400, 'statut');
  equal(answer.text.includes('valeur-secrete'), false, 'fuite');
});

await check('un compte créé existe dans Keycloak avec son rôle, puis est désactivé', async () => {
  const created = await send('POST', '/v1/staff', root, 201, {
    username: `op-${id}`,
    email: `op-${id}@citipod.test`,
    firstName: 'Test',
    lastName: 'E2E',
    roles: ['operator'],
    administrationId: administration.id,
  });
  if (!created.temporaryPassword) throw new Error('mot de passe provisoire absent');
  const path = `/v1/staff/${created.id}`;
  equal((await send('GET', path, root, 200)).roles.join(), 'operator', 'rôles');
  await send('PATCH', path, root, 200, { roles: ['supervisor'] });
  equal((await send('GET', path, root, 200)).roles.join(), 'supervisor', 'rôles modifiés');
  await send('POST', `${path}/reset-password`, root, 200);
  equal((await send('PATCH', path, root, 200, { isActive: false })).isActive, false, 'actif');
  equal((await send('GET', path, root, 200)).email, `op-${id}@citipod.test`, 'e-mail conservé');
  await send('PATCH', path, root, 200, { isActive: true });
});

await check('agency_admin ne voit pas cette administration', async () => {
  const agency = await login('agency_admin', env.PUBLIC_ADMIN_URL);
  await send('GET', `/v1/services/${service.id}`, agency, 404);
  await send('POST', '/v1/administrations', agency, 403, { code: 'PIRATE', name: 'x' });
});

await check('une borne créée se connecte, lit le catalogue, puis est révoquée', async () => {
  const code = `E2E-${id.toUpperCase()}`;
  const center = await send('POST', '/v1/centers', root, 201, { code, name: 'e2e', city: 'Dakar' });
  const terminal = await send('POST', '/v1/terminals', root, 201, { code, centerId: center.id });
  const { clientId, clientSecret } = terminal.credentials;
  const token = await terminalToken(clientSecret, clientId);
  await pingPong(env.PUBLIC_CITIZEN_URL, token);
  const found = await send(
    'GET',
    `/v1/catalog/services?language=wo&q=demarche%20${id}`,
    token,
    200,
  );
  equal(found.map((item) => item.name).join(), `Démarche ${id}`, 'catalogue');

  const path = `/v1/terminals/${terminal.id}`;
  const rotated = await send('POST', `${path}/rotate-secret`, root, 200);
  const old = await terminalToken(clientSecret, clientId).catch(() => 'refusé');
  equal(old, 'refusé', 'ancien secret');
  await terminalToken(rotated.clientSecret, clientId);

  await send('PUT', `${path}/activation`, root, 200, { isActive: false });
  // Le jeton n'est pas expiré, mais la borne est refusée tout de suite.
  equal((await api('/v1/access/me', token)).status, 403, 'jeton en cours');
  const revoked = await terminalToken(rotated.clientSecret, clientId).catch(() => 'refusé');
  equal(revoked, 'refusé', 'borne désactivée');
});

finish();
