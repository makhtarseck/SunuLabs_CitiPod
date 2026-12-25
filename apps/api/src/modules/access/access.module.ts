import { Module } from '@nestjs/common';
import { AccessController } from './access.controller.js';
import { AuthorizationsService } from './authorizations.service.js';

/** Identité courante et habilitations par administration et par service (§10). */
@Module({ controllers: [AccessController], providers: [AuthorizationsService] })
export class AccessModule {}
