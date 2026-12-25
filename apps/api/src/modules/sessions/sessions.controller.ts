import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import type { Transfer } from './session-engine.service.js';
import {
  availabilitySchema,
  type Enqueue,
  enqueueSchema,
  type ListSessions,
  listSessionsSchema,
  SessionsService,
  startSchema,
  transferSchema,
} from './sessions.service.js';

/** Session en cours sur la borne appelante. */
@ApiTags('session de la borne')
@ApiBearerAuth()
@AllowTerminal()
@Controller('v1/terminal/session')
export class TerminalSessionController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  current(@CurrentActor() actor: Actor) {
    return this.sessions.currentOfTerminal(actor);
  }

  @Post()
  @ApiZodBody(startSchema)
  start(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(startSchema)) input: z.infer<typeof startSchema>,
  ) {
    return this.sessions.start(actor, input);
  }

  @Put('queue')
  @ApiZodBody(enqueueSchema)
  enqueue(@CurrentActor() actor: Actor, @Body(new ZodPipe(enqueueSchema)) input: Enqueue) {
    return this.sessions.enqueue(actor, input);
  }

  @Delete('queue')
  leaveQueue(@CurrentActor() actor: Actor) {
    return this.sessions.leaveQueue(actor);
  }

  /** Le citoyen confirme qu'il est toujours là après une coupure. */
  @Post('resume')
  @HttpCode(HttpStatus.OK)
  resume(@CurrentActor() actor: Actor) {
    return this.sessions.resumeOnTerminal(actor);
  }

  @Post('cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(@CurrentActor() actor: Actor): Promise<void> {
    await this.sessions.cancel(actor);
  }

  /** Après une clôture, une fois les données temporaires effacées de la borne. */
  @Post('cleaned')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cleaned(@CurrentActor() actor: Actor): Promise<void> {
    await this.sessions.cleaned(actor);
  }
}

/** Disponibilité de l'opérateur et session qui lui est affectée. */
@ApiTags('opérateur')
@ApiBearerAuth()
@Roles('operator')
@Controller('v1/operator')
export class OperatorController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  status(@CurrentActor() actor: Actor) {
    return this.sessions.operatorStatus(actor);
  }

  @Put('availability')
  @ApiZodBody(availabilitySchema)
  setAvailability(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(availabilitySchema)) { available }: z.infer<typeof availabilitySchema>,
  ) {
    return this.sessions.setAvailability(actor, available);
  }

  @Post('session/accept')
  @HttpCode(HttpStatus.OK)
  accept(@CurrentActor() actor: Actor) {
    return this.sessions.accept(actor);
  }

  /** Reprise après une coupure, une fois le citoyen reconnu. */
  @Post('session/resume')
  @HttpCode(HttpStatus.OK)
  resume(@CurrentActor() actor: Actor) {
    return this.sessions.resumeOnOperator(actor);
  }

  @Get('session/colleagues')
  colleagues(@CurrentActor() actor: Actor) {
    return this.sessions.colleagues(actor);
  }

  @Post('session/transfer')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(transferSchema)
  transfer(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(transferSchema)) target: Transfer,
  ): Promise<void> {
    return this.sessions.transferOwn(actor, target);
  }

  @Post('session/close')
  @HttpCode(HttpStatus.NO_CONTENT)
  close(@CurrentActor() actor: Actor): Promise<void> {
    return this.sessions.closeOwn(actor);
  }
}

/** Suivi et réaffectation des sessions en cours. */
@ApiTags('sessions')
@ApiBearerAuth()
@Controller('v1/sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  @Roles('super_admin', 'agency_admin', 'supervisor', 'operator')
  @ApiZodQuery(listSessionsSchema)
  list(@CurrentActor() actor: Actor, @Query(new ZodPipe(listSessionsSchema)) query: ListSessions) {
    return this.sessions.list(actor, query);
  }

  @Post(':id/transfer')
  @Roles('super_admin', 'agency_admin', 'supervisor')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(transferSchema)
  transfer(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(transferSchema)) target: Transfer,
  ) {
    return this.sessions.transfer(actor, id, target);
  }

  @Post(':id/close')
  @Roles('super_admin', 'agency_admin', 'supervisor')
  @HttpCode(HttpStatus.OK)
  close(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.close(actor, id);
  }
}
