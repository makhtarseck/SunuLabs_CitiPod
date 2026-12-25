// Outils communs aux vérifications de bout en bout, à travers Nginx.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

// Client officiel, déjà présent dans l'image de développement de l'API.
const { io } = createRequire('/repo/apps/api/package.json')('socket.io-client');

export const env = process.env;
let failed = false;

// Nginx accepte 20 requêtes par seconde et par adresse. Tous les scénarios partagent la même : sans
// ce rythme, une machine rapide finit par recevoir des 429. Quelques requêtes peuvent rester
// simultanées, car des scénarios vérifient justement ce cas.
const INTERVAL_MS = 55;
const SIMULTANEOUS = 5;
let nextSlot = 0;
async function pace() {
  const now = performance.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + INTERVAL_MS;
  const wait = slot - now - (SIMULTANEOUS - 1) * INTERVAL_MS;
  if (wait > 0) await delay(wait);
}

// Les URL publiques visent le port de la machine ; dans le réseau de Nginx, c'est 8080.
export async function call(url, { method = 'GET', headers = {}, body } = {}) {
  await pace();
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port: 8080,
        path: target.pathname + target.search,
        method,
        headers: { Host: target.host, ...headers },
        timeout: 8_000,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const bytes = Buffer.concat(chunks);
          resolve({
            status: response.statusCode,
            headers: response.headers,
            bytes,
            text: bytes.toString(),
          });
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error('délai dépassé')));
    request.on('error', reject);
    request.end(body);
  });
}

export async function check(label, run) {
  try {
    await run();
    console.log(`OK     ${label}`);
  } catch (error) {
    failed = true;
    console.log(`ECHEC  ${label} : ${error.message}`);
  }
}

export function equal(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what} : ${actual} au lieu de ${expected}`);
}

const realm = `${env.PUBLIC_AUTH_URL}/realms/citipod/protocol/openid-connect`;

export async function login(username, appUrl) {
  const verifier = randomBytes(32).toString('base64url');
  const redirect = `${appUrl}/`;
  const authorize = new URLSearchParams({
    client_id: 'citipod-staff',
    response_type: 'code',
    scope: 'openid',
    redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  const page = await call(`${realm}/auth?${authorize}`);
  equal(page.status, 200, 'page de connexion');
  const action = /action="([^"]+)"/.exec(page.text)?.[1]?.replaceAll('&amp;', '&');
  if (!action) throw new Error('formulaire de connexion introuvable');
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const answer = await call(action, {
    method: 'POST',
    headers: {
      ...form,
      Cookie: page.headers['set-cookie'].map((cookie) => cookie.split(';')[0]).join('; '),
    },
    body: new URLSearchParams({ username, password: env.DEV_USERS_PASSWORD }).toString(),
  });
  equal(answer.status, 302, 'envoi des identifiants');
  const code = new URL(answer.headers.location).searchParams.get('code');
  const token = await call(`${realm}/token`, {
    method: 'POST',
    headers: form,
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: 'citipod-staff',
      redirect_uri: redirect,
      code,
      code_verifier: verifier,
    }).toString(),
  });
  equal(token.status, 200, 'échange du code');
  return JSON.parse(token.text).access_token;
}

/** Jeton du Device Agent, obtenu avec le secret de la borne. */
export async function agentToken(secret, clientId = 'terminal-demo-borne-01') {
  const answer = await call(`${realm}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: secret,
    }).toString(),
  });
  if (answer.status !== 200) throw new Error(`borne refusée (HTTP ${answer.status})`);
  return JSON.parse(answer.text).access_token;
}

/** Jeton de l'interface citoyen, que l'agent demande pour elle à l'API. */
export async function terminalToken(secret, clientId) {
  const agent = await agentToken(secret, clientId);
  return (await send('POST', '/v1/agent/kiosk-token', agent, 200)).accessToken;
}

export const api = (path, token) =>
  call(`${env.PUBLIC_API_URL}${path}`, token && { headers: { Authorization: `Bearer ${token}` } });

/** Requête JSON authentifiée ; échoue si le statut n'est pas celui attendu. */
export async function send(method, path, token, status, body) {
  const answer = await call(`${env.PUBLIC_API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  equal(answer.status, status, `${method} ${path}`);
  return answer.text ? JSON.parse(answer.text) : null;
}

/** Envoie un fichier, tel quel dans le corps de la requête. */
export const upload = (path, token, content, type, method = 'PUT') =>
  call(`${env.PUBLIC_API_URL}${path}`, {
    method,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      'Content-Type': type,
      'Content-Length': content.length,
    },
    body: content,
  });

/** Connexion temps réel ouverte et tenue, en WebSocket pur, à travers Nginx. */
export function connect(origin, token) {
  const socket = io('http://127.0.0.1:8080', {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    timeout: 5_000,
    auth: { token },
    extraHeaders: { Host: new URL(env.PUBLIC_API_URL).host, Origin: origin },
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.disconnect();
      reject(new Error(error.message === 'unauthorized' ? 'non autorisé' : 'connexion refusée'));
    });
  });
}

export async function pingPong(origin, token) {
  const socket = await connect(origin, token);
  try {
    const pong = new Promise((resolve) => socket.once('pong', resolve));
    socket.emit('ping', { sentAt: 1 });
    await Promise.race([
      pong,
      delay(5_000, undefined, { ref: false }).then(() => {
        throw new Error('pas de réponse en 5 s');
      }),
    ]);
  } finally {
    socket.disconnect();
  }
}

/** Relit jusqu'à obtenir l'état attendu. L'horloge système peut sauter, celle-ci non. */
export async function waitFor(read, expected, seconds) {
  const end = performance.now() + seconds * 1_000;
  let last;
  do {
    last = await read();
    if (last === expected) return;
    await delay(500);
  } while (performance.now() < end);
  throw new Error(`${last} au lieu de ${expected} après ${seconds} s`);
}

export function finish() {
  process.exit(failed ? 1 : 0);
}
