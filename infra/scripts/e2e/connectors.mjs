// Scénario B9 : un dossier part vers l'administration simulée, son document revient et il est remis
// au citoyen. Puis la supervision, telle que chaque rôle la voit.
import { randomUUID } from 'node:crypto';
import {
  api,
  check,
  connect,
  env,
  equal,
  finish,
  login,
  send,
  terminalToken,
  waitFor,
} from './lib.mjs';

const kiosk = '/v1/terminal/session';
const desk = '/v1/operator/session';
const running = env.RUNNING.split(' ');
const root = await login('super_admin', env.PUBLIC_ADMIN_URL);
const agency = await login('agency_admin', env.PUBLIC_ADMIN_URL);
const technician = await login('technician', env.PUBLIC_ADMIN_URL);
const operator = await login('operator_mutualise', env.PUBLIC_OPERATOR_URL);
const citizen = await terminalToken(env.DEV_TERMINAL_SECRET);
const sockets = await Promise.all([
  connect(env.PUBLIC_CITIZEN_URL, citizen),
  connect(env.PUBLIC_OPERATOR_URL, operator),
]);
const act = (path, status = 200, body) => send('POST', `${desk}/${path}`, operator, status, body);

const services = await send('GET', '/v1/catalog/services', citizen, 200);
const serviceId = services.find((item) => item.code === 'casier-judiciaire').id;
async function begin() {
  await send('POST', kiosk, citizen, 201, {});
  await send('PUT', `${kiosk}/queue`, citizen, 200, { serviceId });
  await act('accept');
}
async function end() {
  await act('close', 204);
  await send('POST', `${kiosk}/cleaned`, citizen, 204);
}
await send('PUT', '/v1/operator/availability', operator, 200, { available: true });

let reference;
await check('un dossier déposé part seul vers l’administration, qui le numérote', async () => {
  await begin();
  const [template] = await send('GET', `${desk}/forms`, operator, 200);
  await act('form', 200, { templateId: template.id });
  await send('PUT', `${kiosk}/form/values`, citizen, 200, {
    changes: [
      { field: 'lastName', value: 'Exemple', baseRevision: 0 },
      { field: 'firstName', value: 'Personne', baseRevision: 0 },
      { field: 'birthDate', value: '2000-01-01', baseRevision: 0 },
    ],
  });
  await act('form/review', 204);
  await act('form/request-confirmation', 204);
  const { form } = await send('GET', `${kiosk}/form`, citizen, 200);
  await send('POST', `${kiosk}/form/confirm`, citizen, 204, { revision: form.revision });
  ({ reference } = await act('case/submit', 200, { submissionKey: randomUUID() }));
  await end();
});

await check('son statut avance jusqu’au document disponible', async () => {
  await begin();
  const read = async () => (await act('case/lookup', 200, { reference })).status;
  await waitFor(read, 'DOCUMENT_AVAILABLE', 45);
  const { externalReference } = await act('case/lookup', 200, { reference });
  equal(/^SIM-[0-9A-F]{10}$/.test(externalReference), true, 'numéro');
});

let document;
await check('l’opérateur atteste l’identité, puis la borne reçoit le document', async () => {
  equal((await send('GET', `${kiosk}/documents`, citizen, 200)).length, 0, 'avant');
  await act('case/deliver', 400, { reference });
  await act('case/deliver', 200, { reference, identityVerified: true });
  [document] = await send('GET', `${kiosk}/documents`, citizen, 200);
  const file = await api(`${kiosk}/documents/${document.id}`, citizen);
  equal(file.status, 200, 'statut');
  equal(file.bytes.subarray(0, 5).toString(), '%PDF-', 'format');
  equal(file.headers['cache-control'], 'no-store', 'cache');
  equal((await api(`${kiosk}/documents/${document.id}`, operator)).status, 403, 'opérateur');
});

if (running.includes('device-agent'))
  await check('le document remis s’imprime à la borne', async () => {
    const { peripherals } = await send('GET', `${desk}/peripherals`, operator, 200);
    const { id } = await act('commands', 201, {
      peripheralId: peripherals.find((item) => item.type === 'PRINTER').id,
      request: {
        operation: 'print',
        parameters: { document: 'delivered', attachmentId: document.id },
      },
    });
    const read = async () =>
      (await send('GET', `${desk}/commands`, operator, 200)).find((item) => item.id === id).status;
    await waitFor(read, 'COMPLETED', 15);
  });

await check('la clôture referme l’accès au document', async () => {
  await end();
  equal((await api(`${kiosk}/documents/${document.id}`, citizen)).status, 404, 'statut');
});

await check('le technicien voit les services et les bornes, pas les statistiques', async () => {
  const states = await send('GET', '/v1/monitoring/services', technician, 200);
  const optional = { video: 'livekit', ocr: 'ocr', voice: 'voice' };
  for (const [name, { up }] of Object.entries(states))
    equal(up, !(name in optional) || running.includes(optional[name]), name);
  const { items } = await send('GET', '/v1/monitoring/terminals', technician, 200);
  const demo = items.find((item) => item.code === 'DEMO-BORNE-01');
  equal(demo.issues.includes('OFFLINE'), false, 'borne en ligne');
  if (running.includes('device-agent')) equal(demo.agentVersion, '0.1.0', 'version de l’agent');
  equal((await api('/v1/monitoring/statistics', technician)).status, 403, 'statistiques');
});

await check('chaque administration ne compte que ses sessions', async () => {
  const count = async (token) =>
    (await send('GET', `/v1/monitoring/statistics?serviceId=${serviceId}`, token, 200)).sessions;
  const figures = await count(root);
  equal(figures.assisted >= 2, true, 'sessions accompagnées');
  equal(figures.averageDurationSeconds > 0, true, 'durée');
  equal((await count(agency)).total, 0, 'autre administration');
  await send('GET', '/v1/monitoring/activity', agency, 200);
  await send('GET', '/v1/monitoring/statistics?from=hier', root, 400);
});

await send('PUT', '/v1/operator/availability', operator, 200, { available: false });
for (const socket of sockets) socket.disconnect();
finish();
