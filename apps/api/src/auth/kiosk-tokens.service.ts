import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { decodeProtectedHeader, jwtVerify, SignJWT } from 'jose';
import { ENV, type Env } from '../config/env.js';

const ISSUER = 'citipod-api';
const AUDIENCE = 'citipod-kiosk';
const LIFETIME_MS = 5 * 60_000;

/**
 * Jetons de l'interface citoyen. Le navigateur de la borne n'a ainsi ni le secret, ni les droits du
 * Device Agent. L'algorithme les distingue des jetons Keycloak, toujours signés en RS256.
 */
@Injectable()
export class KioskTokens {
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) env: Env) {
    this.key = new TextEncoder().encode(env.KIOSK_TOKEN_SECRET);
  }

  async issue(terminalId: string): Promise<{ accessToken: string; expiresAt: number }> {
    const expiresAt = Math.floor((Date.now() + LIFETIME_MS) / 1_000) * 1_000;
    const accessToken = await new SignJWT()
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject(terminalId)
      .setExpirationTime(new Date(expiresAt))
      .sign(this.key);
    return { accessToken, expiresAt };
  }

  recognizes(token: string): boolean {
    try {
      return decodeProtectedHeader(token).alg === 'HS256';
    } catch {
      return false;
    }
  }

  async verify(token: string): Promise<{ terminalId: string; expiresAt: number }> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
        requiredClaims: ['sub', 'exp'],
      });
      return { terminalId: payload.sub as string, expiresAt: (payload.exp as number) * 1_000 };
    } catch {
      throw new UnauthorizedException();
    }
  }
}
