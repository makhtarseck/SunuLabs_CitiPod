import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module.js';
import { CasesModule } from '../cases/cases.module.js';
import { FormsModule } from '../forms/forms.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { CommandClock } from './command-clock.service.js';
import {
  AgentController,
  OperatorCommandController,
  TerminalCommandController,
} from './commands.controller.js';
import { CommandsService } from './commands.service.js';

/** Commandes des périphériques, entre l'opérateur et le Device Agent (§4.11). */
@Module({
  imports: [RealtimeModule, SessionsModule, FormsModule, CasesModule],
  controllers: [OperatorCommandController, TerminalCommandController, AgentController],
  providers: [CommandsService, CommandClock],
})
export class CommandsModule {}
