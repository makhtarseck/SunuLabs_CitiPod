import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { type CryptoKey, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { JWKS, TokenVerifier } from '../src/auth/token-verifier.service.js';
import { ENV } from '../src/config/env.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisService } from '../src/database/redis.service.js';
import { HealthController } from '../src/health/health.controller.js';
import { AccessController } from '../src/modules/access/access.controller.js';
import { StorageService } from '../src/storage/storage.service.js';
import { testEnv } from './fixtures.js';

const up = { ping: async () => {} };
let privateKey: CryptoKey;
let publicKey: CryptoKey;

async function createApp(
  options: { s3?: { ping: () => Promise<void> }; env?: Record<string, string> } = {},
) {
  const env = testEnv(options.env);

  @Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }])],
    controllers: [HealthController, AccessController],
    providers: [
      { provide: ENV, useValue: env },
      { provide: JWKS, useValue: async () => publicKey },
      TokenVerifier,
      { provide: PrismaService, useValue: up },
      { provide: RedisService, useValue: up },
      { provide: StorageService, useValue: options.s3 ?? up },
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
    ],
  })
  class TestModule {}

  const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app, env);
  await app.init();
  return app;
}

function token(roles: string[], claims: { iss?: string; aud?: string; exp?: string } = {}) {
  return new SignJWT({ realm_access: { roles } })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject('0b7e9a52-0000-4000-8000-000000000001')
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
  ])('refuse un jeton : %s', async (_label, claims) => {
    await get('/v1/access/me', await token(['super_admin'], claims)).expect(401);
  });

  it('refuse le back-office à un opérateur et la console à un technicien', async () => {
    await get('/v1/access/operator', await token(['operator'])).expect(204);
    await get('/v1/access/admin', await token(['operator'])).expect(403);
    await get('/v1/access/admin', await token(['agency_admin'])).expect(204);
    await get('/v1/access/operator', await token(['technician'])).expect(403);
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
