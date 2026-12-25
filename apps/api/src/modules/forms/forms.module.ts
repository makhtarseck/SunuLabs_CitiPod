import { Module } from '@nestjs/common';
import { RealtimeModule } from '../../realtime/realtime.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import {
  OperatorFormController,
  TemplatesController,
  TerminalFormController,
} from './forms.controller.js';
import { SessionForms } from './session-forms.service.js';
import { TemplatesService } from './templates.service.js';

/** Modèles, versions et formulaires collaboratifs (§4.6, §4.7). */
@Module({
  imports: [RealtimeModule, SessionsModule],
  controllers: [TemplatesController, TerminalFormController, OperatorFormController],
  providers: [TemplatesService, SessionForms],
  exports: [SessionForms],
})
export class FormsModule {}
