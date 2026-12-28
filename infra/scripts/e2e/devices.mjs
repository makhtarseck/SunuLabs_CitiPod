// Scénario B7 : une démarche complète, sans écran, avec le vrai Device Agent de la borne de
// démonstration. L'opérateur numérise, photographie et imprime à distance.
import { randomUUID } from 'node:crypto';
import {
  api,
  call,
  check,
  connect,
  env,
  equal,
  finish,
  login,
  send,
  upload,
  waitFor,
} from './lib.mjs';

if (!env.RUNNING.split(' ').includes('device-agent')) {
  console.log("-      device-agent n'est pas démarré (profil device) : ignoré");
  finish();
}

const kiosk = '/v1/terminal/session';
const desk = '/v1/operator/session';
const id = Date.now().toString(36);
const agency = await login('agency_admin', env.PUBLIC_ADMIN_URL);
const operator = await login('operator', env.PUBLIC_OPERATOR_URL);
const local = (origin) =>
  fetch('http://device-agent:8000/v1/token', { headers: { Origin: origin } });

let citizen;
await check('l’agent remet un jeton à l’interface de la borne, et à elle seule', async () => {
  equal((await local('http://pirate.test')).status, 403, 'autre origine');
  const answer = await local(env.PUBLIC_CITIZEN_URL);
  equal(answer.status, 200, 'statut');
  citizen = (await answer.json()).accessToken;
  equal((await api(kiosk, citizen)).status, 200, 'session');
  const claim = { method: 'POST', headers: { Authorization: `Bearer ${citizen}` } };
  equal((await call(`${env.PUBLIC_API_URL}/v1/agent/commands/claim`, claim)).status, 403, 'agent');
});

const sockets = await Promise.all([
  connect(env.PUBLIC_CITIZEN_URL, citizen),
  connect(env.PUBLIC_OPERATOR_URL, operator),
]);
const steps = [];
sockets[1].on('command.changed', ({ status }) => steps.push(status));

const services = await send('GET', '/v1/catalog/services', citizen, 200);
const serviceId = services.find((item) => item.code === 'extrait-naissance').id;
const { requiredDocuments: initial } = await send('GET', `/v1/services/${serviceId}`, agency, 200);
await send('PATCH', `/v1/services/${serviceId}`, agency, 200, {
  requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true }],
});
const label = { fr: 'Libellé' };
const template = await send('POST', '/v1/forms', agency, 201, {
  serviceId,
  code: `e2e-p-${id}`,
  name: label,
});
const fields = [
  { key: 'fullName', type: 'text', label, required: true },
  { key: 'portrait', type: 'photo', label, required: true },
];
await send('PUT', `/v1/forms/${template.id}/draft`, agency, 200, {
  definition: { sections: [{ key: 'main', title: label, fields }] },
});
await send('POST', `/v1/forms/${template.id}/publish`, agency, 200);

const act = (path, status = 204, body) => send('POST', `${desk}/${path}`, operator, status, body);
let devices;
/** Envoie une commande et attend son résultat. */
async function command(operation, parameters) {
  const { id: peripheralId } = devices.find((item) => item.operation === operation);
  const { id: commandId } = await act('commands', 201, {
    peripheralId,
    request: { operation, parameters },
  });
  const read = async () => {
    const list = await send('GET', `${desk}/commands`, operator, 200);
    const { status, errorCode } = list.find((item) => item.id === commandId);
    return errorCode ? `${status} ${errorCode}` : status;
  };
  if (operation === 'capture') {
    equal(await read(), 'AWAITING_CONSENT', 'sans accord');
    await send('POST', `${kiosk}/commands/${commandId}/consent`, citizen, 204, { accepted: true });
  }
  await waitFor(read, 'COMPLETED', 15);
}
const form = async (base, token) => (await send('GET', `${base}/form`, token, 200)).form;

await check('l’opérateur voit les périphériques détectés par l’agent', async () => {
  await send('PUT', '/v1/operator/availability', operator, 200, { available: true });
  await send('POST', kiosk, citizen, 201, {});
  await send('PUT', `${kiosk}/queue`, citizen, 200, { serviceId });
  await act('accept', 200);
  await act('form', 200, { templateId: template.id });
  const view = await send('GET', `${desk}/peripherals`, operator, 200);
  equal(view.agentConnected, true, 'agent');
  devices = view.peripherals;
  const usable = devices.filter((item) => item.status === 'READY').map((item) => item.type);
  equal(usable.sort().join(), 'CAMERA,PRINTER,SCANNER', 'périphériques');
});

await check('il numérise une pièce, qui rejoint le dossier', async () => {
  await command('scan', { target: { kind: 'SUPPORTING', code: 'cni' }, resolution: 300 });
  equal([...new Set(steps)].join(), 'PENDING,RECEIVED,ACCEPTED,RUNNING,COMPLETED', 'étapes');
  const { attachments, missingDocuments } = (await form(desk, operator)).case;
  equal(missingDocuments.length, 0, 'justificatifs manquants');
  const file = await api(`${desk}/attachments/${attachments[0].id}`, operator);
  equal(file.bytes.subarray(0, 5).toString(), '%PDF-', 'format');
});

await check('il photographie le citoyen, qui a donné son accord', async () => {
  await command('capture', { target: { kind: 'FIELD', code: 'portrait' } });
  equal((await form(kiosk, citizen)).missing.join(), 'fullName', 'champs manquants');
});

await check('le citoyen photographie lui-même une pièce, sans l’agent', async () => {
  const target = { kind: 'SUPPORTING', code: 'cni' };
  const ask = () =>
    act('commands', 201, { request: { operation: 'photograph', parameters: { target } } });
  const refused = await ask();
  await send('POST', `${kiosk}/commands/${refused.id}/consent`, citizen, 204, { accepted: false });
  const { id: commandId } = await ask();
  // Plus d'un mégaoctet : la limite de Nginx est celle des pièces.
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2_000_000)]);
  const path = `${kiosk}/attachments/requests/${commandId}`;
  equal((await upload(path, citizen, photo, 'image/jpeg')).status, 204, 'envoi');
  const { attachments } = (await form(desk, operator)).case;
  const received = attachments.find((item) => item.code === 'cni');
  equal(received.contentType, 'image/jpeg', 'format');
});

await check('une opération hors de la liste est refusée', async () => {
  const [{ id: peripheralId }] = devices;
  const refuse = (request) => act('commands', 400, { peripheralId, request });
  await refuse({ operation: 'shell', parameters: { command: 'id' } });
  await refuse({ operation: 'print', parameters: { document: '/etc/passwd' } });
});

await check('après le dépôt, il imprime le récépissé', async () => {
  await send('PUT', `${kiosk}/form/values`, citizen, 200, {
    changes: [{ field: 'fullName', value: 'Awa Ndiaye', baseRevision: 0 }],
  });
  await act('form/review');
  await act('form/request-confirmation');
  const { revision } = await form(kiosk, citizen);
  await send('POST', `${kiosk}/form/confirm`, citizen, 204, { revision });
  await act('case/submit', 200, { submissionKey: randomUUID() });
  await command('print', { document: 'receipt' });
});

await check('la clôture ferme l’accès aux périphériques', async () => {
  await act('close');
  equal((await api(`${desk}/peripherals`, operator)).status, 404, 'opérateur');
  await send('POST', `${kiosk}/cleaned`, citizen, 204);
});

await send('PATCH', `/v1/services/${serviceId}`, agency, 200, { requiredDocuments: initial });
await send('PUT', '/v1/operator/availability', operator, 200, { available: false });
for (const socket of sockets) socket.disconnect();
finish();
