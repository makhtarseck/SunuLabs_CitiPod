// Scénario B8 : lecture réelle d'une pièce fictive, et vraie voix enregistrée.
// Rien de ce qu'ils proposent ne passe sans qu'une personne l'ait confirmé.
import { readFileSync } from 'node:fs';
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

const running = env.RUNNING.split(' ');
if (!running.includes('ocr') || !running.includes('voice')) {
  console.log('-      ocr et voice ne sont pas démarrés (profil ai) : ignoré');
  finish();
}

const kiosk = '/v1/terminal/session';
const desk = '/v1/operator/session';
const id = Date.now().toString(36);
const agency = await login('agency_admin', env.PUBLIC_ADMIN_URL);
const operator = await login('operator', env.PUBLIC_OPERATOR_URL);
const citizen = await terminalToken(env.DEV_TERMINAL_SECRET);
const sockets = await Promise.all([
  connect(env.PUBLIC_CITIZEN_URL, citizen),
  connect(env.PUBLIC_OPERATOR_URL, operator),
]);
const messages = [];
sockets[0].on('form.changed', (message) => messages.push(message));

const services = await send('GET', '/v1/catalog/services', citizen, 200);
const serviceId = services.find((item) => item.code === 'extrait-naissance').id;
const { requiredDocuments: initial } = await send('GET', `/v1/services/${serviceId}`, agency, 200);
await send('PATCH', `/v1/services/${serviceId}`, agency, 200, {
  requiredDocuments: [{ code: 'cni', label: { fr: 'Pièce d’identité' }, mandatory: true }],
});
const label = { fr: 'Libellé' };
/** Pièce fictive en PDF : le lecteur répare la table des objets, absente ici. */
const specimen = (...lines) => {
  const text = `BT /F1 14 Tf 28 TL 60 780 Td ${lines.map((line) => `(${line}) Tj T*`).join(' ')} ET`;
  return Buffer.from(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length ${text.length} >>
stream
${text}
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
trailer
<< /Size 6 /Root 1 0 R >>
%%EOF
`);
};
const both = (name) => ['IDENTITY_DOCUMENT', 'VOICE'].map((source) => ({ source, name }));
const template = await send('POST', '/v1/forms', agency, 201, {
  serviceId,
  code: `e2e-x-${id}`,
  name: label,
});
const fields = [
  { key: 'lastName', type: 'text', label, required: true, prefill: both('lastName') },
  { key: 'birthDate', type: 'date', label, required: true, prefill: both('birthDate') },
  { key: 'copies', type: 'number', label, voicePrompt: { fr: 'Combien d’exemplaires ?' } },
];
await send('PUT', `/v1/forms/${template.id}/draft`, agency, 200, {
  definition: { sections: [{ key: 'main', title: label, fields }] },
});
await send('POST', `/v1/forms/${template.id}/publish`, agency, 200);

const act = (path, status = 204, body) => send('POST', `${desk}/${path}`, operator, status, body);
/** « L'eau se déverse sur la digue dans une section de 100 pieds de large. » */
const voice = readFileSync('/voices/fr-cent.ogg');
const speak = (query = '', content = voice) =>
  upload(`${kiosk}/form/voice${query}`, citizen, content, 'audio/ogg', 'POST');

await send('PUT', '/v1/operator/availability', operator, 200, { available: true });
await send('POST', kiosk, citizen, 201, {});
await send('PUT', `${kiosk}/queue`, citizen, 200, { serviceId });
await act('accept', 200);
await act('form', 200, { templateId: template.id });

await check('l’opérateur fait lire une pièce, et le formulaire se préremplit', async () => {
  const path = `${kiosk}/attachments/documents/cni`;
  const file = specimen('SPECIMEN', 'Nom : EXEMPLE', 'Date de naissance : 01/02/2000');
  const sent = await upload(path, citizen, file, 'application/pdf');
  equal(sent.status, 200, 'dépôt');
  const { form } = await send('GET', `${desk}/form`, operator, 200);
  const read = await act('form/extract', 200, {
    attachmentId: form.case.attachments[0].id,
    documentType: 'NATIONAL_ID',
  });
  equal(read.simulated, false, 'lecture réelle');
  const { lastName, birthDate } = read.form.values;
  equal(lastName.value, 'EXEMPLE', 'nom');
  equal(birthDate.value, '2000-02-01', 'date');
  equal(lastName.validationStatus, 'PENDING', 'statut');
  equal(lastName.uncertain, false, 'nom sûr');
  equal(messages.at(-1).values.birthDate.validationStatus, 'PENDING', 'vu par la borne');
});

await check('la vérification est refusée tant que personne n’a confirmé', async () => {
  const refused = await act('form/review', 409);
  equal(refused.unconfirmed.join(), 'lastName,birthDate', 'à confirmer');
  await send('POST', `${kiosk}/form/validate`, citizen, 200, {
    fields: [{ field: 'lastName', revision: 1 }],
  });
  await send('PUT', `${kiosk}/form/values`, citizen, 200, {
    changes: [{ field: 'birthDate', value: '2000-01-02', baseRevision: 1 }],
  });
  const { form } = await send('GET', `${desk}/form`, operator, 200);
  equal(form.unconfirmed.length, 0, 'à confirmer');
  equal(form.values.birthDate.validationStatus, 'CORRECTED', 'date corrigée');
});

await check('la voix n’est acceptée qu’une fois activée par l’opérateur', async () => {
  equal((await speak()).status, 409, 'avant');
  await send('PUT', `${desk}/form/voice`, operator, 204, { enabled: true });
  equal(messages.at(-1).voiceEnabled, true, 'signalé à la borne');
  equal((await speak('', Buffer.from('texte'))).status, 415, 'autre format');
  equal((await speak('', Buffer.alloc(2 * 1024 * 1024 + 1))).status, 413, 'trop long');
});

await check('le citoyen répond à une question, sans écraser le reste', async () => {
  const question = await api(`${kiosk}/form/questions/copies/audio`, citizen);
  // Lue seulement si une personne l'a enregistrée. Sinon, la borne l'affiche.
  const recorded = question.bytes.subarray(0, 4).toString() === 'RIFF';
  equal(question.status, recorded ? 200 : 422, 'question');
  const answer = await speak('?field=copies');
  equal(answer.status, 200, 'réponse');
  const heard = JSON.parse(answer.text);
  equal(heard.simulated, false, 'écoute réelle');
  const { copies } = heard.form.values;
  equal(copies.value, 100, 'nombre entendu');
  equal(copies.source, 'VOICE', 'source');
  equal(copies.validationStatus, 'PENDING', 'statut');
  equal((await speak('?field=birthDate')).status, 422, 'aucune date dans cette phrase');
  const { form } = await send('GET', `${desk}/form`, operator, 200);
  equal(form.values.birthDate.value, '2000-01-02', 'saisie humaine gardée');
  await send('POST', `${kiosk}/form/validate`, citizen, 200, {
    fields: [{ field: 'copies', revision: 1 }],
  });
  await act('form/review');
});

await check('la documentation OpenAPI décrit l’extraction', async () => {
  const { paths } = JSON.parse((await call(`${env.PUBLIC_API_URL}/docs-json`)).text);
  const voice = paths['/v1/terminal/session/form/voice'].post.requestBody.content;
  equal(Object.keys(voice).join(), 'audio/webm,audio/ogg,audio/wav', 'formats');
  equal(Boolean(paths['/v1/operator/session/form/extract'].post.requestBody), true, 'lecture');
});

await act('close');
await send('POST', `${kiosk}/cleaned`, citizen, 204);
await send('PATCH', `/v1/services/${serviceId}`, agency, 200, { requiredDocuments: initial });
await send('PUT', '/v1/operator/availability', operator, 200, { available: false });
for (const socket of sockets) socket.disconnect();
finish();
