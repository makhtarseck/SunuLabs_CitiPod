import type { IncomingMessage } from 'node:http';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { KioskTokens } from '../../auth/kiosk-tokens.service.js';
import { type Actor, CurrentActor, terminalId } from '../../auth/principal.js';
import { AgentOnly, AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { ApiFileBody, Download, readFile, stream } from '../../common/files.js';
import { ApiZodBody, ZodPipe } from '../../common/zod.js';
import {
  CommandsService,
  type Consent,
  consentSchema,
  type CreateCommand,
  createCommandSchema,
  type Progress,
  progressSchema,
  type Report,
  reportSchema,
} from './commands.service.js';

/** Périphériques de la borne, commandés par l'opérateur. */
@ApiTags('opérateur')
@ApiBearerAuth()
@Roles('operator')
@Controller('v1/operator/session')
export class OperatorCommandController {
  constructor(private readonly commands: CommandsService) {}

  @Get('peripherals')
  peripherals(@CurrentActor() actor: Actor) {
    return this.commands.peripherals(actor);
  }

  @Get('commands')
  list(@CurrentActor() actor: Actor) {
    return this.commands.list(actor, 'operator');
  }

  @Post('commands')
  @ApiZodBody(createCommandSchema)
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(createCommandSchema)) input: CreateCommand,
  ) {
    return this.commands.create(actor, input);
  }
}

/** Le citoyen voit ce que l'opérateur demande à la borne. */
@ApiTags('session de la borne')
@ApiBearerAuth()
@AllowTerminal()
@Controller('v1/terminal/session')
export class TerminalCommandController {
  constructor(private readonly commands: CommandsService) {}

  @Get('commands')
  list(@CurrentActor() actor: Actor) {
    return this.commands.list(actor, 'terminal');
  }

  /** Accepte ou refuse la photo demandée par l'opérateur, ou signale une caméra en panne. */
  @Post('commands/:id/consent')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(consentSchema)
  consent(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(consentSchema)) answer: Consent,
  ): Promise<void> {
    return this.commands.consent(actor, id, answer);
  }

  /** Photo d'une pièce demandée par l'opérateur. L'envoyer vaut accord. */
  @Put('attachments/requests/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiFileBody(['image/jpeg'])
  async photograph(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: IncomingMessage,
  ): Promise<void> {
    await this.commands.photograph(actor, id, await readFile(request));
  }
}

/** Routes du Device Agent. Elles sont fermées à l'interface citoyen, et réciproquement. */
@ApiTags('device agent')
@ApiBearerAuth()
@AgentOnly()
@Controller('v1/agent')
export class AgentController {
  constructor(
    private readonly commands: CommandsService,
    private readonly tokens: KioskTokens,
  ) {}

  /** Jeton de cinq minutes pour l'interface citoyen, sans aucun droit sur les périphériques. */
  @Post('kiosk-token')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  kioskToken(@CurrentActor() actor: Actor) {
    return this.tokens.issue(terminalId(actor));
  }

  @Put('peripherals')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(reportSchema)
  report(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(reportSchema)) input: Report,
  ): Promise<void> {
    return this.commands.report(actor, input);
  }

  @Post('commands/claim')
  @HttpCode(HttpStatus.OK)
  claim(@CurrentActor() actor: Actor) {
    return this.commands.claim(actor);
  }

  @Put('commands/:id/status')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(progressSchema)
  progress(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(progressSchema)) input: Progress,
  ): Promise<void> {
    return this.commands.progress(actor, id, input);
  }

  @Put('commands/:id/result')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiFileBody()
  async result(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: IncomingMessage,
  ): Promise<void> {
    await this.commands.result(actor, id, await readFile(request));
  }

  @Get('commands/:id/document')
  @Download('application/pdf')
  async document(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return stream(await this.commands.document(actor, id));
  }
}
