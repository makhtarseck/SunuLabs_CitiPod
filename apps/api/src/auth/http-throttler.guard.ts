import { createHash } from 'node:crypto';
import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';

/** Limite les requêtes HTTP. Les messages WebSocket sont limités par la passerelle. */
@Injectable()
export class HttpThrottlerGuard extends ThrottlerGuard {
  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    return context.getType() !== 'http';
  }

  /**
   * Compte par jeton, et par adresse IP sans jeton : les opérateurs d'un même centre partagent
   * une adresse. Nginx garde une limite globale par adresse, donc changer de jeton n'aide pas.
   */
  protected override async getTracker(request: Request): Promise<string> {
    const { authorization } = request.headers;
    if (!authorization) return request.ip ?? 'inconnue';
    return createHash('sha256').update(authorization).digest('base64url');
  }
}
