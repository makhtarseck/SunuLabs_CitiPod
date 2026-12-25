import { type Env, parseEnv } from '../src/config/env.js';

export const validEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'fatal',
  DATABASE_URL: 'postgresql://u:p@postgres:5432/citipod',
  REDIS_URL: 'redis://:p@redis:6379',
  S3_ENDPOINT: 'http://s3:8333',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'citipod',
  S3_ACCESS_KEY_ID: 'cle',
  S3_SECRET_ACCESS_KEY: 'secret-de-test-0123456789',
  KEYCLOAK_ISSUER: 'http://auth.localhost:8080/realms/citipod',
  KEYCLOAK_JWKS_URL: 'http://keycloak:8080/realms/citipod/protocol/openid-connect/certs',
  KEYCLOAK_AUDIENCE: 'citipod-api',
  KEYCLOAK_TOKEN_URL: 'http://keycloak:8080/realms/citipod/protocol/openid-connect/token',
  KEYCLOAK_ADMIN_URL: 'http://keycloak:8080/admin/realms/citipod',
  KEYCLOAK_API_CLIENT_ID: 'citipod-api',
  KEYCLOAK_API_CLIENT_SECRET: 'secret-de-test-0123456789',
  KEYCLOAK_STAFF_CLIENT_ID: 'citipod-staff',
  KIOSK_TOKEN_SECRET: 'jeton-de-test-0123456789-0123456789-ab',
  LIVEKIT_URL: 'http://livekit:7880',
  OCR_URL: 'http://ocr:8000',
  VOICE_URL: 'http://voice:8000',
  LIVEKIT_PUBLIC_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'citipod',
  LIVEKIT_API_SECRET: 'secret-de-test-0123456789-0123456789',
  CORS_ORIGINS: 'http://citoyen.localhost:8080,http://console.localhost:8080',
};

export const testEnv = (overrides: Record<string, string> = {}): Env =>
  parseEnv({ ...validEnv, ...overrides });
