import { Module } from '@nestjs/common';
import { FormsModule } from '../forms/forms.module.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import { Attachments } from './attachments.service.js';
import { CaseCleaner } from './case-cleaner.service.js';
import {
  CasesController,
  OperatorCaseController,
  TerminalCaseController,
} from './cases.controller.js';
import { CasesService } from './cases.service.js';
import { SessionCases } from './session-cases.service.js';

/** Dossiers administratifs : pièces, dépôt, récépissé et suivi (§4.12). */
@Module({
  imports: [SessionsModule, FormsModule],
  controllers: [TerminalCaseController, OperatorCaseController, CasesController],
  providers: [Attachments, SessionCases, CasesService, CaseCleaner],
  exports: [Attachments, SessionCases],
})
export class CasesModule {}
