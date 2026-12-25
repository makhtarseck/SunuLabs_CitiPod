import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { errors } from 'jose';
import { ENV, type Env } from '../config/env.js';
import { ScopedDatabase } from '../database/scoped-database.service.js';
import { KioskTokens } from './kiosk-tokens.service.js';
import type { Principal } from './principal.js';
import { type TokenIdentity, TokenVerifier } from './token-verifier.service.js';

/**
 * Transforme un jeton en identité connue de la base, pour HTTP comme pour WebSocket.
 * La base est relue à chaque fois : une désactivation prend effet sans attendre
 * l'expiration du jeton.
 */
@Injectable()
export class Authenticator {
  private readonly logger = new Logger(Authenticator.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly verifier: TokenVerifier,
    private readonly db: ScopedDatabase,
    private readonly kiosks: KioskTokens,
  ) {}

  async authenticate(token: string): Promise<{ principal: Principal; expiresAt: number }> {
    if (this.kiosks.recognizes(token)) {
      const { terminalId, expiresAt } = await this.kiosks.verify(token);
      return { principal: await this.resolveTerminal('terminal', { id: terminalId }), expiresAt };
    }
    const identity = await this.verify(token);
    const principal = identity.isTerminal
      ? await this.resolveTerminal('agent', { keycloakClientId: identity.clientId })
      : await this.resolveStaff(identity);
    return { principal, expiresAt: identity.expiresAt };
  }

  private async verify(token: string): Promise<TokenIdentity> {
    try {
      return await this.verifier.verify(token);
    } catch (error) {
      if (!(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout) {
        this.logger.error('Clés Keycloak injoignables');
        throw new ServiceUnavailableException();
      }
      this.logger.debug(`Jeton refusé (${error.code})`);
      throw new UnauthorizedException();
    }
  }

  private async resolveTerminal(
    kind: 'agent' | 'terminal',
    where: { id: string } | { keycloakClientId: string },
  ): Promise<Principal> {
    const terminal = await this.db.asSystem((tx) =>
      tx.terminal.findUnique({
        where,
        select: { id: true, centerId: true, isActive: true },
      }),
    );
    if (!terminal?.isActive) throw new ForbiddenException('Borne inconnue ou désactivée');
    return { kind, terminalId: terminal.id, centerId: terminal.centerId };
  }

  private async resolveStaff({ subject, clientId, roles }: TokenIdentity): Promise<Principal> {
    // Un jeton émis pour une autre application n'est pas accepté, même avec la bonne audience.
    if (clientId !== this.env.KEYCLOAK_STAFF_CLIENT_ID) throw new UnauthorizedException();
    const user = await this.db.asSystem((tx) =>
      tx.user.findUnique({
        where: { keycloakId: subject },
        select: {
          id: true,
          isActive: true,
          administrationId: true,
          administration: { select: { isActive: true } },
          authorizations: {
            where: {
              administration: { isActive: true },
              service: { isActive: true },
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
            select: { administrationId: true, serviceId: true },
          },
        },
      }),
    );
    if (!user?.isActive || user.administration?.isActive === false)
      throw new ForbiddenException('Compte inconnu ou désactivé');
    const administrationIds = new Set(user.authorizations.map((item) => item.administrationId));
    if (user.administrationId) administrationIds.add(user.administrationId);
    return {
      kind: 'staff',
      userId: user.id,
      roles,
      administrationId: user.administrationId,
      administrationIds: [...administrationIds],
      serviceIds: user.authorizations.map((item) => item.serviceId),
    };
  }
}
