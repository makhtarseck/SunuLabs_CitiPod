import { isRole, type Role, TERMINAL_ROLE } from '@citipod/shared';
import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import { ENV, type Env } from '../config/env.js';

export const JWKS = Symbol('JWKS');

/** Clés lues sur l'URL interne, alors que l'émetteur vérifié est l'URL publique. */
export const jwksProvider = {
  provide: JWKS,
  inject: [ENV],
  useFactory: (env: Env): JWTVerifyGetKey => createRemoteJWKSet(new URL(env.KEYCLOAK_JWKS_URL)),
};

/** Contenu vérifié d'un jeton. Ne dit pas encore si le compte est connu et actif. */
export interface TokenIdentity {
  subject: string;
  clientId: string;
  roles: readonly Role[];
  isTerminal: boolean;
  /** Expiration, en millisecondes. */
  expiresAt: number;
}

@Injectable()
export class TokenVerifier {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(JWKS) private readonly jwks: JWTVerifyGetKey,
  ) {}

  async verify(token: string): Promise<TokenIdentity> {
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: this.env.KEYCLOAK_ISSUER,
      audience: this.env.KEYCLOAK_AUDIENCE,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'azp'],
    });
    const access = payload.realm_access as { roles?: unknown } | undefined;
    const roles: unknown[] = Array.isArray(access?.roles) ? access.roles : [];
    return {
      subject: payload.sub as string,
      clientId: String(payload.azp),
      roles: roles.filter(isRole),
      isTerminal: roles.includes(TERMINAL_ROLE),
      expiresAt: (payload.exp as number) * 1000,
    };
  }
}
