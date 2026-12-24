import { isRole } from '@citipod/shared';
import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import { ENV, type Env } from '../config/env.js';
import type { AuthenticatedUser } from './authenticated-user.js';

export const JWKS = Symbol('JWKS');

/** Clés lues sur l'URL interne, alors que l'émetteur vérifié est l'URL publique. */
export const jwksProvider = {
  provide: JWKS,
  inject: [ENV],
  useFactory: (env: Env): JWTVerifyGetKey => createRemoteJWKSet(new URL(env.KEYCLOAK_JWKS_URL)),
};

@Injectable()
export class TokenVerifier {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(JWKS) private readonly jwks: JWTVerifyGetKey,
  ) {}

  async verify(token: string): Promise<AuthenticatedUser> {
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: this.env.KEYCLOAK_ISSUER,
      audience: this.env.KEYCLOAK_AUDIENCE,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp'],
    });
    const access = payload.realm_access as { roles?: unknown } | undefined;
    const roles = Array.isArray(access?.roles) ? access.roles.filter(isRole) : [];
    return { id: payload.sub as string, roles };
  }
}
