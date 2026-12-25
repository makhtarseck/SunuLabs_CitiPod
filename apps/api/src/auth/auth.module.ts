import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Authenticator } from './authenticator.service.js';
import { HttpThrottlerGuard } from './http-throttler.guard.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RolesGuard } from './roles.guard.js';
import { jwksProvider, TokenVerifier } from './token-verifier.service.js';

/** Gardes globales, dans l'ordre : débit, authentification, rôles. */
@Global()
@Module({
  providers: [
    jwksProvider,
    TokenVerifier,
    Authenticator,
    { provide: APP_GUARD, useClass: HttpThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [Authenticator],
})
export class AuthModule {}
