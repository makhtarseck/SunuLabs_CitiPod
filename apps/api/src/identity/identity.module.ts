import { Global, Module } from '@nestjs/common';
import { KeycloakAdmin } from './keycloak-admin.service.js';

@Global()
@Module({ providers: [KeycloakAdmin], exports: [KeycloakAdmin] })
export class IdentityModule {}
