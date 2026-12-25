// Outils communs aux vérifications de bout en bout, à travers Nginx.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';

export const env = process.env;
let failed = false;

// Les URL publiques visent le port de la machine ; dans le réseau de Nginx, c'est 8080.
export function call(url, { method = 'GET', headers = {}, body } = {}) {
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
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, text }),
        );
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

/** Jeton d'une borne, comme l'obtient le Device Agent. */
export async function terminalToken(secret, clientId = 'terminal-demo-borne-01') {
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

/** Dialogue Socket.IO minimal, en WebSocket pur, à travers Nginx. */
export function pingPong(origin, token) {
  return new Promise((resolve, reject) => {
    const url = new URL('/socket.io/?EIO=4&transport=websocket', env.PUBLIC_API_URL);
    const request = http.request({
      host: '127.0.0.1',
      port: 8080,
      path: url.pathname + url.search,
      headers: {
        Host: url.host,
        Origin: origin,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      },
    });
    const timer = setTimeout(() => {
      request.destroy();
      reject(new Error('pas de réponse en 5 s'));
    }, 5_000);
    const finish = (settle, value) => {
      clearTimeout(timer);
      request.destroy();
      settle(value);
    };
    const send = (socket, text) => {
      const data = Buffer.from(text);
      const mask = randomBytes(4);
      socket.write(
        Buffer.concat([
          data.length < 126
            ? Buffer.from([0x81, 0x80 | data.length])
            : Buffer.from([0x81, 0x80 | 126, data.length >> 8, data.length & 0xff]),
          mask,
          data.map((byte, index) => byte ^ mask[index % 4]),
        ]),
      );
    };
    request.on('response', (response) =>
      finish(reject, new Error(`connexion refusée (HTTP ${response.statusCode})`)),
    );
    request.on('error', (error) => finish(reject, error));
    request.on('upgrade', (_response, socket, head) => {
      let received = '';
      const read = (chunk) => {
        received += chunk.toString('latin1');
        if (received.includes('42["pong"')) finish(resolve, undefined);
        else if (received.includes('40{')) send(socket, '42["ping",{"sentAt":1}]');
        else if (received.includes('44{')) finish(reject, new Error('non autorisé'));
        else if (received.includes('0{')) send(socket, `40${JSON.stringify({ token })}`);
      };
      socket.on('data', read);
      socket.on('error', () => {});
      if (head.length) read(head);
    });
    request.end();
  });
}

export function finish() {
  process.exit(failed ? 1 : 0);
}
