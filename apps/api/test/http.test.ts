import { Controller, Get, Global, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { type CryptoKey, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module.js';
import { KioskTokens } from '../src/auth/kiosk-tokens.service.js';
import { AgentOnly } from '../src/auth/roles.decorator.js';
import { JWKS } from '../src/auth/token-verifier.service.js';
import { ConfigModule } from '../src/config/config.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { ScopedDatabase } from '../src/database/scoped-database.service.js';
import { RedisService } from '../src/database/redis.service.js';
import { HealthController } from '../src/health/health.controller.js';
import { AccessController } from '../src/modules/access/access.controller.js';
import { AuthorizationsService } from '../src/modules/access/authorizations.service.js';
import { StorageService } from '../src/storage/storage.service.js';
import { testEnv } from './fixtures.js';

const USER = '0b7e9a52-0000-4000-8000-000000000001';
/** Base simulée : un seul compte et une seule borne sont connus. */
const directory = { userActive: true, terminalActive: true };
const transaction = {
  user: {
    findUnique: async ({ where }: { where: { keycloakId: string } }) =>
      where.keycloakId === USER
        ? {
            id: USER,
            isActive: directory.userActive,
            administrationId: null,
            administration: null,
            authorizations: [],
          }
        : null,
  },
  terminal: {
    findUnique: async ({ where }: { where: { keycloakClientId?: string; id?: string } }) =>
      where.keycloakClientId === 'terminal-1' || where.id === 't1'
        ? { id: 't1', centerId: 'c1', isActive: directory.terminalActive }
        : null,
  },
};

@Global()
@Module({
  providers: [
    {
      provide: ScopedDatabase,
      useValue: { asSystem: (work: (tx: unknown) => unknown) => work(transaction) },
    },
  ],
  exports: [ScopedDatabase],
})
class DirectoryModule {}

@Controller('agent')
@AgentOnly()
class AgentRoute {
  @Get()
  get() {
    return 'agent';
  }
}

const up = { ping: async () => {} };
let privateKey: CryptoKey;
let publicKey: CryptoKey;

async function createApp(
  options: { s3?: { ping: () => Promise<void> }; env?: Record<string, string> } = {},
) {
  const env = testEnv(options.env);

  @Module({
    imports: [
      ConfigModule.forRoot(env),
      ThrottlerModule.forRoot([{ ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }]),
      DirectoryModule,
      AuthModule,
    ],
    controllers: [HealthController, AccessController, AgentRoute],
    providers: [
      { provide: AuthorizationsService, useValue: {} },
      { provide: PrismaService, useValue: up },
      { provide: RedisService, useValue: up },
      { provide: StorageService, useValue: options.s3 ?? up },
    ],
  })
  class TestModule {}

  const module = await Test.createTestingModule({ imports: [TestModule] })
    .overrideProvider(JWKS)
    .useValue(async () => publicKey)
    .compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app, env);
  await app.init();
  return app;
}

function token(
  roles: string[],
  claims: { iss?: string; aud?: string; exp?: string; azp?: string; sub?: string } = {},
) {
  return new SignJWT({ realm_access: { roles }, azp: claims.azp ?? 'citipod-staff' })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject(claims.sub ?? USER)
    .setIssuer(claims.iss ?? testEnv().KEYCLOAK_ISSUER)
    .setAudience(claims.aud ?? 'citipod-api')
    .setExpirationTime(claims.exp ?? '5m')
    .sign(privateKey);
}

describe('API HTTP', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ privateKey, publicKey } = await generateKeyPair('RS256'));
    app = await createApp();
  });
  afterAll(() => app.close());

  const get = (path: string, bearer?: string) => {
    const call = request(app.getHttpServer()).get(path);
    return bearer ? call.set('Authorization', `Bearer ${bearer}`) : call;
  };

  it('est vivante et prête', async () => {
    await get('/health/live').expect(200, { status: 'ok' });
    await get('/health/ready').expect(200, {
      status: 'ok',
      checks: { postgres: 'up', redis: 'up', s3: 'up' },
    });
  });

  it('répond 503 sans divulguer la cause si S3 est absent', async () => {
    const broken = await createApp({
      s3: { ping: () => Promise.reject(new Error('mot-de-passe-interne')) },
    });
    const response = await request(broken.getHttpServer()).get('/health/ready').expect(503);
    expect(response.body.checks).toEqual({ postgres: 'up', redis: 'up', s3: 'down' });
    expect(response.text).not.toContain('mot-de-passe-interne');
    await broken.close();
  });

  it('refuse une requête sans jeton', () => get('/v1/access/me').expect(401));

  it('accepte un jeton valide et ne garde que les rôles connus', async () => {
    const response = await get('/v1/access/me', await token(['operator', 'offline_access']));
    expect(response.status).toBe(200);
    expect(response.body.roles).toEqual(['operator']);
  });

  it.each([
    ['émetteur interne Docker', { iss: 'http://keycloak:8080/realms/citipod' }],
    ['autre audience', { aud: 'account' }],
    ['jeton expiré', { exp: '-1m' }],
    ['autre application', { azp: 'application-inconnue' }],
  ])('refuse un jeton : %s', async (_label, claims) => {
    await get('/v1/access/me', await token(['super_admin'], claims)).expect(401);
  });

  it('refuse le back-office à un opérateur et la console à un technicien', async () => {
    await get('/v1/access/operator', await token(['operator'])).expect(204);
    await get('/v1/access/admin', await token(['operator'])).expect(403);
    await get('/v1/access/admin', await token(['agency_admin'])).expect(204);
    await get('/v1/access/admin', await token(['supervisor'])).expect(204);
    await get('/v1/access/operator', await token(['technician'])).expect(403);
  });

  it('refuse un compte absent de la base, ou désactivé malgré un jeton valide', async () => {
    const unknown = { sub: '0b7e9a52-0000-4000-8000-00000000dead' };
    await get('/v1/access/me', await token(['super_admin'], unknown)).expect(403);
    directory.userActive = false;
    await get('/v1/access/me', await token(['super_admin'])).expect(403);
    directory.userActive = true;
  });

  it('sépare les droits de l’agent, de l’interface citoyen et du personnel', async () => {
    const agent = await token(['terminal'], { azp: 'terminal-1' });
    const { accessToken: kiosk } = await app.get(KioskTokens).issue('t1');
    await get('/agent', agent).expect(200);
    await get('/agent', kiosk).expect(403);
    await get('/agent', await token(['super_admin'])).expect(403);
    // Le jeton de l'agent n'ouvre ni les données du citoyen, ni celles du personnel.
    await get('/v1/access/me', agent).expect(403);
    await get('/v1/access/admin', agent).expect(403);
  });

  it('refuse un jeton d’interface falsifié, expiré ou d’un autre usage', async () => {
    const forge = (claims: { aud?: string; exp?: string; secret?: string }) =>
      new SignJWT()
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuer('citipod-api')
        .setAudience(claims.aud ?? 'citipod-kiosk')
        .setSubject('t1')
        .setExpirationTime(claims.exp ?? '5m')
        .sign(new TextEncoder().encode(claims.secret ?? testEnv().KIOSK_TOKEN_SECRET));
    await get('/v1/access/me', await forge({})).expect(200);
    await get('/v1/access/me', await forge({ aud: 'autre' })).expect(401);
    await get('/v1/access/me', await forge({ exp: '-1m' })).expect(401);
    // Celui de LiveKit est aussi en HS256 : un autre secret ne passe pas.
    const secret = testEnv().LIVEKIT_API_SECRET;
    await get('/v1/access/me', await forge({ secret })).expect(401);
  });

  it('reconnaît une borne, sans lui ouvrir les routes du personnel', async () => {
    const { accessToken: terminal } = await app.get(KioskTokens).issue('t1');
    const me = await get('/v1/access/me', terminal).expect(200);
    expect(me.body).toEqual({ kind: 'terminal', terminalId: 't1', centerId: 'c1' });
    await get('/v1/access/admin', terminal).expect(403);
    await get('/v1/access/authorizations', terminal).expect(403);
    // Un agent ne gagne rien à porter aussi un rôle du personnel.
    const mixed = await token(['terminal', 'super_admin'], { azp: 'terminal-1' });
    await get('/v1/access/admin', mixed).expect(403);
  });

  it('refuse une borne inconnue ou désactivée', async () => {
    await get('/agent', await token(['terminal'], { azp: 'terminal-x' })).expect(403);
    directory.terminalActive = false;
    await get('/agent', await token(['terminal'], { azp: 'terminal-1' })).expect(403);
    const { accessToken } = await app.get(KioskTokens).issue('t1');
    await get('/v1/access/me', accessToken).expect(403);
    directory.terminalActive = true;
  });

  it("n'autorise en CORS que les origines connues", async () => {
    const known = await get('/health/live').set('Origin', 'http://citoyen.localhost:8080');
    expect(known.headers['access-control-allow-origin']).toBe('http://citoyen.localhost:8080');
    const unknown = await get('/health/live').set('Origin', 'http://pirate.test');
    expect(unknown.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('expose /docs hors production seulement', async () => {
    await get('/docs').expect(200);
    const production = await createApp({ env: { NODE_ENV: 'production' } });
    await request(production.getHttpServer()).get('/docs').expect(404);
    await production.close();
  });

  it('limite le débit', async () => {
    const limited = await createApp({ env: { RATE_LIMIT_PER_MINUTE: '2' } });
    const server = limited.getHttpServer();
    await request(server).get('/v1/access/me').expect(401);
    await request(server).get('/v1/access/me').expect(401);
    await request(server).get('/v1/access/me').expect(429);
    await limited.close();
  });
});
