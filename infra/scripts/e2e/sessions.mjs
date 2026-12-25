// Scénario B3 : deux bornes, un opérateur dédié et un mutualisé, transfert, coupure et reprise.
// Dure environ 45 s : la coupure attend le vrai délai d'absence (30 s).
import { check, connect, env, equal, finish, login, send, terminalToken, waitFor } from './lib.mjs';

const id = Date.now().toString(36);
const root = await login('super_admin', env.PUBLIC_ADMIN_URL);
const dedicated = await login('operator', env.PUBLIC_OPERATOR_URL);
const shared = await login('operator_mutualise', env.PUBLIC_OPERATOR_URL);
const sockets = [];
const open = async (origin, token) => {
  const socket = await connect(origin, token);
  sockets.push(socket);
  return socket;
};

const center = await send('POST', '/v1/centers', root, 201, {
  code: `S-${id.toUpperCase()}`,
  name: 'e2e',
  city: 'Dakar',
});
async function newTerminal(n) {
  const code = `S${n}-${id.toUpperCase()}`;
  const created = await send('POST', '/v1/terminals', root, 201, { code, centerId: center.id });
  const { clientId, clientSecret } = created.credentials;
  const token = await terminalToken(clientSecret, clientId);
  return { id: created.id, token, socket: await open(env.PUBLIC_CITIZEN_URL, token) };
}

const base = '/v1/terminal/session';
const current = async (token) => (await send('GET', base, token, 200)).session;
const state = async (token) => (await current(token))?.state ?? 'aucune';
const available = (token, value) =>
  send('PUT', '/v1/operator/availability', token, 200, { available: value });
const act = (token, action, status = 200, body) =>
  send('POST', `/v1/operator/session/${action}`, token, status, body);

const one = await newTerminal(1);
const two = await newTerminal(2);
const catalog = await send('GET', '/v1/catalog/services', one.token, 200);
const serviceOf = (code) => catalog.find((item) => item.code === code).id;
const birth = serviceOf('extrait-naissance');
const record = serviceOf('casier-judiciaire');
const console1 = await open(env.PUBLIC_OPERATOR_URL, dedicated);
await open(env.PUBLIC_OPERATOR_URL, shared);
await available(dedicated, false);
await available(shared, false);

await check('sans opérateur, le citoyen connaît sa place et peut changer d’avis', async () => {
  await send('POST', base, one.token, 201, { language: 'fr' });
  const queued = await send('PUT', `${base}/queue`, one.token, 200, { serviceId: birth });
  equal(queued.state, 'QUEUED', 'état');
  equal(queued.waiting.position, 1, 'position');
  equal(queued.waiting.estimatedSeconds, null, 'attente');
  equal((await send('DELETE', `${base}/queue`, one.token, 200)).state, 'SERVICE_SELECTION', 'état');
  await send('PUT', `${base}/queue`, one.token, 200, { serviceId: birth });
});

await check('configuration A : seul l’opérateur de l’administration est affecté', async () => {
  equal((await available(shared, true)).session, null, 'opérateur mutualisé');
  const notified = new Promise((resolve) => console1.once('session.changed', resolve));
  equal((await available(dedicated, true)).session.state, 'CONNECTING', 'opérateur dédié');
  equal((await notified).state, 'CONNECTING', 'notification');
  equal((await act(dedicated, 'accept')).state, 'CONNECTED', 'acceptation');
});

await check('configuration B : le mutualisé est affecté à la seconde borne, isolée', async () => {
  await send('POST', base, two.token, 201, { language: 'wo' });
  await send('PUT', `${base}/queue`, two.token, 200, { serviceId: record });
  await act(shared, 'accept');
  const [first, second] = [await current(one.token), await current(two.token)];
  equal(first.operator.id === second.operator.id, false, 'même opérateur');
  equal(first.id === second.id, false, 'même session');
  equal(second.state, 'CONNECTED', 'état');
  await send('POST', `/v1/sessions/${second.id}/close`, dedicated, 403);
});

await check('un transfert attend, puis passe à l’opérateur libéré', async () => {
  await act(dedicated, 'transfer', 204, { serviceId: record });
  equal(await state(one.token), 'QUEUED', 'transférée');
  await act(shared, 'close', 204);
  equal(await state(two.token), 'SESSION_CLOSING', 'clôture');
  await send('POST', `${base}/cleaned`, two.token, 204);
  equal(await state(two.token), 'aucune', 'borne libre');
  equal(await state(one.token), 'CONNECTING', 'réaffectée');
  await act(shared, 'accept');
});

await check('une action hors de son état est refusée (409)', async () => {
  await act(shared, 'accept', 409);
  await send('PUT', `${base}/queue`, one.token, 409, { serviceId: birth });
});

await check('après une coupure réseau, l’opérateur confirme la reprise', async () => {
  one.socket.disconnect();
  await waitFor(() => state(one.token), 'CONNECTION_LOST', 45);
  await act(shared, 'resume', 409);
  await open(env.PUBLIC_CITIZEN_URL, one.token);
  await waitFor(() => state(one.token), 'SESSION_RECOVERY', 15);
  equal((await act(shared, 'resume')).state, 'CONNECTED', 'reprise');
});

await check('la supervision voit les files et clôt la session', async () => {
  const queues = await send('GET', '/v1/queues', root, 200);
  equal(queues.find((item) => item.serviceId === record).operatorsOnDuty, 1, 'en service');
  const { id: sessionId } = await current(one.token);
  equal(
    (await send('POST', `/v1/sessions/${sessionId}/close`, root, 200)).state,
    'SESSION_CLOSING',
    'état',
  );
  await send('POST', `${base}/cleaned`, one.token, 204);
});

await available(dedicated, false);
await available(shared, false);
for (const terminal of [one, two])
  await send('PUT', `/v1/terminals/${terminal.id}/activation`, root, 200, { isActive: false });
for (const socket of sockets) socket.disconnect();
finish();
