// Scénario B6 : pièces, dépôt sans doublon, récépissé, sauvegarde, reprise et traitement.
import { randomBytes, randomUUID } from 'node:crypto';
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
  terminalToken,
  upload,
} from './lib.mjs';

const id = Date.now().toString(36);
const root = await login('super_admin', env.PUBLIC_ADMIN_URL);
const agency = await login('agency_admin', env.PUBLIC_ADMIN_URL);
const operator = await login('operator', env.PUBLIC_OPERATOR_URL);
const code = `D-${id.toUpperCase()}`;
const center = await send('POST', '/v1/centers', root, 201, { code, name: 'e2e', city: 'Dakar' });
const created = await send('POST', '/v1/terminals', root, 201, { code, centerId: center.id });
const citizen = await terminalToken(created.credentials.clientSecret, created.credentials.clientId);
const sockets = await Promise.all([
  connect(env.PUBLIC_CITIZEN_URL, citizen),
  connect(env.PUBLIC_OPERATOR_URL, operator),
]);

const kiosk = '/v1/terminal/session';
const desk = '/v1/operator/session';
const act = (path, body, status = 200) => send('POST', `${desk}/${path}`, operator, status, body);
const view = async () => (await send('GET', `${kiosk}/form`, citizen, 200)).form;
const put = async (path, content, type, status) => {
  const answer = await upload(`${kiosk}/attachments/${path}`, citizen, content, type);
  equal(answer.status, status, `dépôt ${path}`);
  return status === 200 ? JSON.parse(answer.text).form : null;
};
const name = (value, baseRevision = 0) =>
  send('PUT', `${kiosk}/form/values`, citizen, 200, {
    changes: [{ field: 'fullName', value, baseRevision }],
  });
async function begin() {
  await send('POST', kiosk, citizen, 201, {});
  await send('PUT', `${kiosk}/queue`, citizen, 200, { serviceId });
  await act('accept');
}
async function end() {
  await act('close', undefined, 204);
  await send('POST', `${kiosk}/cleaned`, citizen, 204);
}
async function agree() {
  await act('form/review', undefined, 204);
  await act('form/request-confirmation', undefined, 204);
  await send('POST', `${kiosk}/form/confirm`, citizen, 204, { revision: (await view()).revision });
}

const catalog = await send('GET', '/v1/catalog/services', citizen, 200);
const serviceId = catalog.find((item) => item.code === 'extrait-naissance').id;
const { requiredDocuments: initial } = await send('GET', `/v1/services/${serviceId}`, agency, 200);
await send('PATCH', `/v1/services/${serviceId}`, agency, 200, {
  requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true }],
});
const label = { fr: 'Libellé' };
const template = await send('POST', '/v1/forms', agency, 201, {
  serviceId,
  code: `e2e-d-${id}`,
  name: label,
});
await send('PUT', `/v1/forms/${template.id}/draft`, agency, 200, {
  definition: {
    sections: [
      {
        key: 'main',
        title: label,
        fields: [
          { key: 'fullName', type: 'text', label, required: true },
          { key: 'portrait', type: 'photo', label, required: true },
        ],
      },
    ],
  },
});
await send('POST', `/v1/forms/${template.id}/publish`, agency, 200);
await send('PUT', '/v1/operator/availability', operator, 200, { available: true });

// Neuf mégaoctets au contenu aléatoire : proche de la limite, et impossible à compresser.
const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(9 * 1024 * 1024)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(200_000)]);
const submissionKey = randomUUID();
let reference;
let caseId;

await check('la borne dépose un PDF de 9 Mo et une photo, relus à l’identique', async () => {
  await begin();
  await act('form', { templateId: template.id });
  await put('documents/cni', pdf, 'application/pdf', 200);
  const form = await put('fields/portrait', jpeg, 'image/jpeg', 200);
  equal(form.case.missingDocuments.length, 0, 'justificatifs manquants');
  for (const { code, id } of form.case.attachments) {
    const file = await api(`${desk}/attachments/${id}`, operator);
    equal(file.status, 200, code);
    equal(file.bytes.equals(code === 'cni' ? pdf : jpeg), true, `contenu ${code}`);
    equal(file.headers['cache-control'], 'no-store', 'cache');
  }
});

await check('un fichier trop lourd, déguisé ou envoyé sans identité est refusé', async () => {
  await put('documents/cni', Buffer.alloc(11 * 1024 * 1024), 'application/pdf', 413);
  await put('documents/cni', Buffer.from('<script>'), 'application/pdf', 415);
  await put('documents/autre', pdf.subarray(0, 100), 'application/pdf', 404);
  const path = `${kiosk}/attachments/documents/cni`;
  equal((await upload(path, null, jpeg, 'image/jpeg')).status, 401, 'sans jeton');
  equal((await upload(path, operator, jpeg, 'image/jpeg')).status, 403, 'opérateur');
  // Ailleurs, la limite reste d'un mégaoctet.
  equal((await upload(`${kiosk}/form/values`, citizen, pdf, 'text/plain')).status, 413, 'autre');
});

await check('trois envois simultanés du dépôt n’en font qu’un', async () => {
  await name('Awa Ndiaye');
  await act('case/submit', { submissionKey }, 409);
  await agree();
  // Avant le dépôt, le citoyen annule ; il ne clôt pas.
  await send('POST', `${kiosk}/close`, citizen, 409);
  const answers = await Promise.all([1, 2, 3].map(() => act('case/submit', { submissionKey })));
  equal(new Set(answers.map((item) => JSON.stringify(item))).size, 1, 'réponses différentes');
  ({ reference } = answers[0]);
  equal((await send('GET', kiosk, citizen, 200)).session.state, 'DOCUMENT_DELIVERY', 'état');
});

await check('la borne reçoit le récépissé, clôt la session, puis n’y a plus accès', async () => {
  const receipt = await api(`${kiosk}/receipt`, citizen);
  equal(receipt.status, 200, 'statut');
  equal(receipt.bytes.subarray(0, 5).toString(), '%PDF-', 'format');
  await send('POST', `${kiosk}/close`, citizen, 204);
  equal((await send('GET', '/v1/operator', operator, 200)).session, null, 'opérateur libéré');
  await send('POST', `${kiosk}/cleaned`, citizen, 204);
  equal((await api(`${kiosk}/receipt`, citizen)).status, 404, 'après la session');
});

await check('un dossier sauvegardé se reprend dans une autre session', async () => {
  await begin();
  await act('form', { templateId: template.id });
  await name('Modou Fall');
  const saved = (await act('case/save')).form.case;
  equal(saved.status, 'AWAITING_DOCUMENTS', 'statut');
  await end();
  await begin();
  const { form } = await act('case/resume', { reference: saved.reference.toLowerCase() });
  equal(form.values.fullName.value, 'Modou Fall', 'saisie');
  equal((await act('case/lookup', { reference })).status, 'SUBMITTED', 'suivi du premier');
});

await check(
  'l’administration traite le dossier déposé, le super_admin ne le voit pas',
  async () => {
    const { items } = await send('GET', `/v1/cases?reference=${reference}`, agency, 200);
    equal(items.length, 1, 'dossiers');
    caseId = items[0].id;
    const found = await send('GET', `/v1/cases/${caseId}`, agency, 200);
    equal(found.form.values.fullName.value, 'Awa Ndiaye', 'nom');
    const [first] = found.attachments;
    equal((await api(`/v1/cases/${caseId}/attachments/${first.id}`, agency)).status, 200, 'pièce');
    for (const token of [root, operator, citizen])
      equal((await api(`/v1/cases/${caseId}`, token)).status, 403, 'accès');
    await send('PUT', `/v1/cases/${caseId}/status`, agency, 200, { status: 'IN_PROGRESS' });
    await send('PUT', `/v1/cases/${caseId}/status`, agency, 400, { status: 'REJECTED' });
    await send('PUT', `/v1/cases/${caseId}/status`, agency, 200, {
      status: 'REJECTED',
      note: 'Pièce illisible',
    });
    equal((await act('case/lookup', { reference })).statusNote, 'Pièce illisible', 'motif');
  },
);

await check('la documentation OpenAPI décrit les dossiers', async () => {
  const { paths } = JSON.parse((await call(`${env.PUBLIC_API_URL}/docs-json`)).text);
  equal('/v1/cases/{id}/status' in paths, true, 'traitement');
  const content = paths[`${kiosk}/attachments/documents/{code}`].put.requestBody.content;
  equal('application/pdf' in content, true, 'dépôt');
});

await end();
await send('PATCH', `/v1/services/${serviceId}`, agency, 200, { requiredDocuments: initial });
await send('PUT', '/v1/operator/availability', operator, 200, { available: false });
await send('PUT', `/v1/terminals/${created.id}/activation`, root, 200, { isActive: false });
for (const socket of sockets) socket.disconnect();
finish();
