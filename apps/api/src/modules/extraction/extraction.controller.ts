import type { IncomingMessage } from 'node:http';
import { AUDIO_TYPES, MAX_AUDIO_BYTES } from '@citipod/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { ApiFileBody, Download, readFile, stream } from '../../common/files.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import {
  hearSchema,
  readDocumentSchema,
  SessionExtraction,
  voiceSchema,
} from './session-extraction.service.js';

/** Voix du citoyen. */
@ApiTags('session de la borne')
@ApiBearerAuth()
@AllowTerminal()
@Controller('v1/terminal/session/form')
export class TerminalExtractionController {
  constructor(private readonly extraction: SessionExtraction) {}

  /** Réponse orale : à un champ précis, ou à plusieurs si `field` est absent. */
  @Post('voice')
  @HttpCode(HttpStatus.OK)
  @ApiZodQuery(hearSchema)
  @ApiFileBody(AUDIO_TYPES)
  async hear(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(hearSchema)) { field }: z.infer<typeof hearSchema>,
    @Req() request: IncomingMessage,
  ) {
    return this.extraction.hear(actor, await readFile(request, MAX_AUDIO_BYTES), field);
  }

  /** Question d'un champ, lue à voix haute. */
  @Get('questions/:key/audio')
  @Download('audio/wav')
  async question(@CurrentActor() actor: Actor, @Param('key') key: string) {
    const content = await this.extraction.question(actor, key);
    return stream({ content, contentType: 'audio/wav', name: 'question.wav' });
  }
}

@ApiTags('opérateur')
@ApiBearerAuth()
@Roles('operator')
@Controller('v1/operator/session/form')
export class OperatorExtractionController {
  constructor(private readonly extraction: SessionExtraction) {}

  /** Lit une pièce du dossier et préremplit le formulaire, à confirmer ensuite. */
  @Post('extract')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(readDocumentSchema)
  read(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(readDocumentSchema)) input: z.infer<typeof readDocumentSchema>,
  ) {
    return this.extraction.readDocument(actor, input);
  }

  /** Active ou coupe la saisie vocale du citoyen. */
  @Put('voice')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(voiceSchema)
  setVoice(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(voiceSchema)) { enabled }: z.infer<typeof voiceSchema>,
  ): Promise<void> {
    return this.extraction.setVoice(actor, enabled);
  }
}
