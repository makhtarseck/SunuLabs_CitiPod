import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RolesGuard } from './roles.guard.js';
import { jwksProvider, TokenVerifier } from './token-verifier.service.js';

/** Gardes globales : l'authentification passe avant le contrôle des rôles. */
@Module({
  providers: [
    jwksProvider,
    TokenVerifier,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AuthModule {}
