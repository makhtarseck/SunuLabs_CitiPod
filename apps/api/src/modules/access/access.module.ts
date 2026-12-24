import { Module } from '@nestjs/common';
import { AccessController } from './access.controller.js';

/** Habilitations par administration et par service (§10). Seul le contrôle des rôles existe. */
@Module({ controllers: [AccessController] })
export class AccessModule {}
