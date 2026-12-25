// Scénario B5 : un formulaire créé sans modifier le code, rempli à deux, vérifié et confirmé.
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
} from './lib.mjs';

const id = Date.now().toString(36);
const root = await login('super_admin', env.PUBLIC_ADMIN_URL);
const agency = await login('agency_admin', env.PUBLIC_ADMIN_URL);
const operator = await login('operator', env.PUBLIC_OPERATOR_URL);
const code = `F-${id.toUpperCase()}`;
const center = await send('POST', '/v1/centers', root, 201, { code, name: 'e2e', city: 'Dakar' });
const created = await send('POST', '/v1/terminals', root, 201, { code, centerId: center.id });
const citizen = await terminalToken(created.credentials.clientSecret, created.credentials.clientId);
const sockets = await Promise.all([
  connect(env.PUBLIC_CITIZEN_URL, citizen),
  connect(env.PUBLIC_OPERATOR_URL, operator),
]);

const kiosk = '/v1/terminal/session';
const desk = '/v1/operator/session';
const write = (base, token, status, ...changes) =>
  send('PUT', `${base}/form/values`, token, status, {
    changes: changes.map(([field, value, baseRevision = 0]) => ({ field, value, baseRevision })),
  });
const view = async (base, token) => (await send('GET', `${base}/form`, token, 200)).form;
const nextForm = (socket) => new Promise((resolve) => socket.once('form.changed', resolve));

const catalog = await send('GET', '/v1/catalog/services', citizen, 200);
const serviceId = catalog.find((item) => item.code === 'extrait-naissance').id;
// Sans pièce exigée : elles ont leur propre scénario.
const { requiredDocuments: initial } = await send('GET', `/v1/services/${serviceId}`, agency, 200);
await send('PATCH', `/v1/services/${serviceId}`, agency, 200, { requiredDocuments: [] });
let template;

await check('la documentation OpenAPI décrit les formulaires', async () => {
  const answer = await call(`${env.PUBLIC_API_URL}/docs-json`);
  equal(answer.status, 200, 'statut');
  equal('/v1/forms/{id}/draft' in JSON.parse(answer.text).paths, true, 'route');
});

await check('agency_admin crée et publie un formulaire, sans modifier le code', async () => {
  const label = { fr: 'Libellé' };
  template = await send('POST', '/v1/forms', agency, 201, {
    serviceId,
    code: `e2e-${id}`,
    name: { fr: 'Formulaire e2e' },
  });
  const field = (key, type, extra) => ({ key, type, label, ...extra });
  const define = (...fields) => ({
    definition: { sections: [{ key: 'main', title: label, fields }] },
  });
  const draft = `/v1/forms/${template.id}/draft`;
  await send('PUT', draft, agency, 400, define(field('a', 'text'), field('a', 'text')));
  await send(
    'PUT',
    draft,
    agency,
    200,
    define(
      field('fullName', 'text', { required: true }),
      field('phone', 'phone'),
      field('agree', 'confirmation', { required: true }),
    ),
  );
  const published = await send('POST', `/v1/forms/${template.id}/publish`, agency, 200);
  equal(published.status, 'PUBLISHED', 'version');
});

await check('l’opérateur l’ouvre, le citoyen saisit, l’opérateur le voit aussitôt', async () => {
  await send('PUT', '/v1/operator/availability', operator, 200, { available: true });
  await send('POST', kiosk, citizen, 201, {});
  await send('PUT', `${kiosk}/queue`, citizen, 200, { serviceId });
  await send('POST', `${desk}/accept`, operator, 200);
  await send('POST', `${desk}/form`, operator, 200, { templateId: template.id });
  const seen = nextForm(sockets[1]);
  await write(kiosk, citizen, 200, ['fullName', 'Awa Ndiaye'], ['phone', '77 123 45 67']);
  equal((await seen).values.phone.value, '+221771234567', 'téléphone reçu');
});

await check('le contrôle passe à l’opérateur, puis revient au citoyen', async () => {
  await write(desk, operator, 409, ['fullName', 'X', 1]);
  const notified = nextForm(sockets[0]);
  await send('PUT', `${desk}/form/holder`, operator, 204, { holder: 'OPERATOR' });
  equal((await notified).holder, 'OPERATOR', 'détenteur');
  await write(kiosk, citizen, 409, ['fullName', 'X', 1]);
  await write(desk, operator, 409, ['fullName', 'Périmé', 0]);
  await write(desk, operator, 200, ['fullName', 'Awa Ndiaye Ba', 1]);
  const [last] = await send('GET', `${desk}/form/history`, operator, 200);
  equal(`${last.source} ${last.value}`, 'OPERATOR Awa Ndiaye Ba', 'historique');
  await send('PUT', `${desk}/form/holder`, operator, 204, { holder: 'CITIZEN' });
});

await check('la vérification exige l’accord du citoyen, puis fige la saisie', async () => {
  await send('POST', `${desk}/form/review`, operator, 409);
  await write(kiosk, citizen, 200, ['agree', true]);
  await send('POST', `${desk}/form/review`, operator, 204);
  await write(kiosk, citizen, 409, ['fullName', 'X', 2]);
  await send('POST', `${desk}/form/request-confirmation`, operator, 204);
  const { revision } = await view(kiosk, citizen);
  await send('POST', `${kiosk}/form/confirm`, citizen, 204, { revision });
  equal((await view(desk, operator)).confirmedAt === null, false, 'confirmation');
});

await check('après la clôture, la borne n’a plus accès au formulaire', async () => {
  await send('POST', `${desk}/close`, operator, 204);
  equal((await api(`${kiosk}/form`, citizen)).status, 409, 'statut');
  await send('POST', `${kiosk}/cleaned`, citizen, 204);
  equal((await api(`${kiosk}/form`, citizen)).status, 404, 'statut');
});

await send('PATCH', `/v1/services/${serviceId}`, agency, 200, { requiredDocuments: initial });
await send('PUT', '/v1/operator/availability', operator, 200, { available: false });
await send('PUT', `/v1/terminals/${created.id}/activation`, root, 200, { isActive: false });
for (const socket of sockets) socket.disconnect();
finish();
