import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module.js';
import { AccessController } from './access.controller.js';
import { AuthorizationsService } from './authorizations.service.js';
import { StaffController } from './staff.controller.js';
import { StaffService } from './staff.service.js';

/** Identité courante, comptes du personnel et habilitations (§4.15, §10). */
@Module({
  imports: [RealtimeModule],
  controllers: [AccessController, StaffController],
  providers: [AuthorizationsService, StaffService],
})
export class AccessModule {}
