import { Module } from '@nestjs/common';
import { CasesModule } from '../cases/cases.module.js';
import { FormsModule } from '../forms/forms.module.js';
import { AiServices } from './ai-services.service.js';
import {
  OperatorExtractionController,
  TerminalExtractionController,
} from './extraction.controller.js';
import { ExtractionEngine } from './extraction-engine.service.js';
import { SessionExtraction } from './session-extraction.service.js';

/** Moteur commun d'extraction, lecture des pièces et saisie vocale (§4.8 à §4.10). */
@Module({
  imports: [FormsModule, CasesModule],
  controllers: [TerminalExtractionController, OperatorExtractionController],
  providers: [AiServices, ExtractionEngine, SessionExtraction],
  exports: [ExtractionEngine],
})
export class ExtractionModule {}
