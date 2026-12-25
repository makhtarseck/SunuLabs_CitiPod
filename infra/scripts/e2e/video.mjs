// Scénario B4 : accès à la visio avec le vrai serveur LiveKit, transfert et invitation.
// Vérifie l'entrée et la sortie des salles, pas l'image ni le son.
import { check, connect, env, equal, finish, login, send, terminalToken, waitFor } from './lib.mjs';

if (!env.RUNNING.split(' ').includes('livekit')) {
  console.log("-      livekit n'est pas démarré (profil video) : ignoré");
  finish();
}

const id = Date.now().toString(36);
const root = await login('super_admin', env.PUBLIC_ADMIN_URL);
const shared = await login('operator_mutualise', env.PUBLIC_OPERATOR_URL);
const dedicated = await login('operator', env.PUBLIC_OPERATOR_URL);
const code = `V-${id.toUpperCase()}`;
const center = await send('POST', '/v1/centers', root, 201, { code, name: 'e2e', city: 'Dakar' });
const created = await send('POST', '/v1/terminals', root, 201, { code, centerId: center.id });
const terminal = await terminalToken(
  created.credentials.clientSecret,
  created.credentials.clientId,
);
const sockets = await Promise.all([
  connect(env.PUBLIC_CITIZEN_URL, terminal),
  connect(env.PUBLIC_OPERATOR_URL, shared),
  connect(env.PUBLIC_OPERATOR_URL, dedicated),
]);

/** Entre dans la salle par la signalisation de LiveKit, comme le fait son SDK. */
async function enter({ token }) {
  const url = new URL('/rtc', env.LIVEKIT_INTERNAL_URL.replace(/^http/, 'ws'));
  url.search = new URLSearchParams({ access_token: token, protocol: '15', sdk: 'js' });
  const socket = new WebSocket(url);
  const call = { inside: false };
  socket.addEventListener('close', () => (call.inside = false));
  await new Promise((resolve, reject) => {
    // Le premier message confirme l'entrée dans la salle.
    socket.addEventListener('message', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('entrée refusée')), { once: true });
    setTimeout(() => reject(new Error('pas de réponse de LiveKit')), 5_000).unref();
  });
  call.inside = true;
  return call;
}
const refused = (access) =>
  enter(access).then(
    () => false,
    () => true,
  );

const base = '/v1/terminal/session';
const join = (path, token, status = 200) => send('POST', path, token, status);
const status = (token) => send('GET', '/v1/operator', token, 200);
const catalog = await send('GET', '/v1/catalog/services', terminal, 200);
const birth = catalog.find((item) => item.code === 'extrait-naissance').id;
for (const token of [shared, dedicated])
  await send('PUT', '/v1/operator/availability', token, 200, { available: false });

let citizenCall;
let operatorCall;
let operatorAccess;
await check('la visio s’ouvre à l’acceptation, pas avant', async () => {
  await send('PUT', '/v1/operator/availability', dedicated, 200, { available: true });
  await send('POST', base, terminal, 201, {});
  await send('PUT', `${base}/queue`, terminal, 200, { serviceId: birth });
  await join(`${base}/video`, terminal, 409);
  await send('POST', '/v1/operator/session/accept', dedicated, 200);
  citizenCall = await enter(await join(`${base}/video`, terminal));
  operatorAccess = await join('/v1/operator/session/video', dedicated);
  operatorCall = await enter(operatorAccess);
});

await check('un jeton modifié est refusé par LiveKit', async () => {
  const [head, body] = operatorAccess.token.split('.');
  equal(await refused({ token: `${head}.${body}.AAAA` }), true, 'refus');
});

await check('un collègue invité entre après avoir accepté, puis est retiré', async () => {
  await send('PUT', '/v1/operator/availability', shared, 200, { available: true });
  const guestId = (await send('GET', '/v1/access/me', shared, 200)).userId;
  await send('PUT', '/v1/operator/session/guest', dedicated, 204, { operatorId: guestId });
  equal((await status(shared)).invitation.guestJoinedAt, null, 'invitation');
  await join('/v1/operator/invitation/video', shared, 404);
  await send('POST', '/v1/operator/invitation/accept', shared, 204);
  const guestCall = await enter(await join('/v1/operator/invitation/video', shared));
  await send('DELETE', '/v1/operator/session/guest', dedicated, 204);
  await waitFor(async () => guestCall.inside, false, 15);
  equal(citizenCall.inside && operatorCall.inside, true, 'les autres restent');
});

await check('au transfert, tout le monde quitte l’ancienne salle', async () => {
  const record = catalog.find((item) => item.code === 'casier-judiciaire').id;
  await send('POST', '/v1/operator/session/transfer', dedicated, 204, { serviceId: record });
  await waitFor(async () => citizenCall.inside || operatorCall.inside, false, 15);
  await send('POST', '/v1/operator/session/accept', shared, 200);
  citizenCall = await enter(await join(`${base}/video`, terminal));
  const next = await enter(await join('/v1/operator/session/video', shared));
  equal(citizenCall.inside && next.inside, true, 'nouvelle salle');
  await join('/v1/operator/session/video', dedicated, 404);
});

await check('un ancien jeton ne rejoint personne, et sa salle est refermée', async () => {
  const ghost = await enter(operatorAccess);
  await waitFor(async () => ghost.inside, false, 25);
  equal(citizenCall.inside, true, 'appel en cours');
});

await check('la clôture ferme la salle', async () => {
  await send('POST', '/v1/operator/session/close', shared, 204);
  await waitFor(async () => citizenCall.inside, false, 15);
  await join(`${base}/video`, terminal, 404);
  await send('POST', `${base}/cleaned`, terminal, 204);
});

for (const token of [shared, dedicated])
  await send('PUT', '/v1/operator/availability', token, 200, { available: false });
await send('PUT', `/v1/terminals/${created.id}/activation`, root, 200, { isActive: false });
for (const socket of sockets) socket.disconnect();
finish();
