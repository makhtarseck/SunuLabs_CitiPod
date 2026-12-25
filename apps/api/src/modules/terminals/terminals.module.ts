import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module.js';
import { CentersController, TerminalsController } from './terminals.controller.js';
import { TerminalsService } from './terminals.service.js';

/** Centres de proximité, bornes et périphériques déclarés (§4.15). */
@Module({
  imports: [RealtimeModule],
  controllers: [CentersController, TerminalsController],
  providers: [TerminalsService],
})
export class TerminalsModule {}
