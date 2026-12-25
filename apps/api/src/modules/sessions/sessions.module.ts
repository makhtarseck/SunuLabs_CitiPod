import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module.js';
import { VideoModule } from '../video/video.module.js';
import { InvitationsService } from './invitations.service.js';
import { SessionClock } from './session-clock.service.js';
import { SessionEngine } from './session-engine.service.js';
import { SessionVideo } from './session-video.service.js';
import {
  OperatorController,
  SessionsController,
  TerminalSessionController,
} from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

/** Cycle de vie des sessions (§9), affectation des opérateurs (§4.4) et visio (§4.5). */
@Module({
  imports: [RealtimeModule, VideoModule],
  controllers: [TerminalSessionController, OperatorController, SessionsController],
  providers: [SessionEngine, SessionsService, SessionClock, SessionVideo, InvitationsService],
  exports: [SessionEngine],
})
export class SessionsModule {}
