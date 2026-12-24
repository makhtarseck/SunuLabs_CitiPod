import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { errors } from 'jose';
import type { AuthenticatedRequest } from './authenticated-user.js';
import { IS_PUBLIC } from './public.decorator.js';
import { TokenVerifier } from './token-verifier.service.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: TokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    // Les gardes globales couvrent aussi les WebSockets. Tant que leur authentification
    // n'existe pas, seul un événement marqué @Public() est accepté.
    if (context.getType() !== 'http') throw new UnauthorizedException();

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();

    try {
      request.user = await this.verifier.verify(token);
      return true;
    } catch (error) {
      const keysUnavailable =
        !(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout;
      if (keysUnavailable) {
        this.logger.error('Clés Keycloak injoignables');
        throw new ServiceUnavailableException();
      }
      this.logger.debug(`Jeton refusé (${error.code})`);
      throw new UnauthorizedException();
    }
  }
}
