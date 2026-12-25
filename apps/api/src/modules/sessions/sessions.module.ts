import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module.js';
import { SessionClock } from './session-clock.service.js';
import { SessionEngine } from './session-engine.service.js';
import {
  OperatorController,
  SessionsController,
  TerminalSessionController,
} from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

/** Cycle de vie des sessions (§9) et affectation des opérateurs (§4.4). */
@Module({
  imports: [RealtimeModule],
  controllers: [TerminalSessionController, OperatorController, SessionsController],
  providers: [SessionEngine, SessionsService, SessionClock],
  exports: [SessionEngine],
})
export class SessionsModule {}
