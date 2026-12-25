import type { IncomingMessage } from 'node:http';
import { ATTACHMENT_TYPES } from '@citipod/shared';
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
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { ApiFileBody, Download, readFile, stream } from '../../common/files.js';
import { lowerCode } from '../../common/fields.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import { Attachments } from './attachments.service.js';
import {
  CasesService,
  type ListCases,
  listCasesSchema,
  type MoveCase,
  moveCaseSchema,
} from './cases.service.js';
import {
  deliverSchema,
  referenceSchema,
  SessionCases,
  submitSchema,
} from './session-cases.service.js';

type Reference = z.infer<typeof referenceSchema>;

/** Pièces et récépissé, côté citoyen. */
@ApiTags('session de la borne')
@ApiBearerAuth()
@AllowTerminal()
@Controller('v1/terminal/session')
export class TerminalCaseController {
  constructor(
    private readonly attachments: Attachments,
    private readonly cases: SessionCases,
  ) {}

  /** Remplit un champ `document` ou `photo` du formulaire. */
  @Put('attachments/fields/:key')
  @ApiFileBody()
  async putField(
    @CurrentActor() actor: Actor,
    @Param('key') code: string,
    @Req() request: IncomingMessage,
  ) {
    return this.attachments.put(actor, { kind: 'FIELD', code }, await readFile(request));
  }

  /** Dépose un justificatif demandé par le service. */
  @Put('attachments/documents/:code')
  @ApiFileBody()
  async putDocument(
    @CurrentActor() actor: Actor,
    @Param('code') code: string,
    @Req() request: IncomingMessage,
  ) {
    return this.attachments.put(actor, { kind: 'SUPPORTING', code }, await readFile(request));
  }

  @Get('attachments/:id')
  @Download(...ATTACHMENT_TYPES)
  async read(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return stream(await this.attachments.read(actor, 'terminal', id));
  }

  @Delete('attachments/:id')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.attachments.remove(actor, 'terminal', id);
  }

  @Get('receipt')
  @Download('application/pdf')
  async receipt(@CurrentActor() actor: Actor) {
    return stream(await this.cases.receipt(actor, 'terminal'));
  }

  /** Documents que l'opérateur est en train de remettre. */
  @Get('documents')
  documents(@CurrentActor() actor: Actor) {
    return this.cases.documents(actor, 'terminal');
  }

  @Get('documents/:id')
  @Download('application/pdf')
  async document(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return stream(await this.cases.document(actor, id));
  }
}

/** Dossier de la session, côté opérateur. */
@ApiTags('opérateur')
@ApiBearerAuth()
@Roles('operator')
@Controller('v1/operator')
export class OperatorCaseController {
  constructor(
    private readonly attachments: Attachments,
    private readonly cases: SessionCases,
  ) {}

  @Get('session/attachments/:id')
  @Download(...ATTACHMENT_TYPES)
  async read(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return stream(await this.attachments.read(actor, 'operator', id));
  }

  @Get('invitation/attachments/:id')
  @Download(...ATTACHMENT_TYPES)
  async readAsGuest(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return stream(await this.attachments.read(actor, 'guest', id));
  }

  /** Retire une pièce illisible, pour que le citoyen la dépose de nouveau. */
  @Delete('session/attachments/:id')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.attachments.remove(actor, 'operator', id);
  }

  /** Garde le dossier incomplet pour plus tard. */
  @Post('session/case/save')
  @HttpCode(HttpStatus.OK)
  save(@CurrentActor() actor: Actor) {
    return this.cases.save(actor);
  }

  @Post('session/case/resume')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(referenceSchema)
  resume(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(referenceSchema)) { reference }: Reference,
  ) {
    return this.cases.resume(actor, reference);
  }

  /** Statut d'un dossier déjà déposé. La référence reste ainsi hors des journaux d'accès. */
  @Post('session/case/lookup')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(referenceSchema)
  lookup(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(referenceSchema)) { reference }: Reference,
  ) {
    return this.cases.lookup(actor, reference);
  }

  /** Remet au citoyen les documents délivrés. L'opérateur atteste avoir vérifié son identité. */
  @Post('session/case/deliver')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(deliverSchema)
  deliver(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(deliverSchema)) { reference }: z.infer<typeof deliverSchema>,
  ) {
    return this.cases.deliver(actor, reference);
  }

  /** Documents en cours de remise : leur liste, sans leur contenu. */
  @Get('session/documents')
  documents(@CurrentActor() actor: Actor) {
    return this.cases.documents(actor, 'operator');
  }

  @Post('session/case/submit')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(submitSchema)
  submit(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(submitSchema)) { submissionKey }: z.infer<typeof submitSchema>,
  ) {
    return this.cases.submit(actor, submissionKey);
  }

  @Get('session/receipt')
  @Download('application/pdf')
  async receipt(@CurrentActor() actor: Actor) {
    return stream(await this.cases.receipt(actor, 'operator'));
  }
}

/** Dossiers déposés. Le super_admin gère la plateforme, pas les données des citoyens. */
@ApiTags('dossiers')
@ApiBearerAuth()
@Roles('agency_admin', 'supervisor')
@Controller('v1/cases')
export class CasesController {
  constructor(private readonly cases: CasesService) {}

  @Get()
  @ApiZodQuery(listCasesSchema)
  list(@CurrentActor() actor: Actor, @Query(new ZodPipe(listCasesSchema)) query: ListCases) {
    return this.cases.list(actor, query);
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.cases.get(actor, id);
  }

  @Get(':id/receipt')
  @Download('application/pdf')
  async receipt(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return stream(await this.cases.receipt(actor, id));
  }

  @Get(':id/attachments/:attachmentId')
  @Download(...ATTACHMENT_TYPES)
  async attachment(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return stream(await this.cases.attachment(actor, id, attachmentId));
  }

  @Put(':id/status')
  @ApiZodBody(moveCaseSchema)
  move(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(moveCaseSchema)) input: MoveCase,
  ) {
    return this.cases.move(actor, id, input);
  }

  /** Dépose un document délivré, si l'administration n'a pas de connecteur. */
  @Put(':id/documents/:code')
  @Roles('agency_admin')
  @ApiFileBody(['application/pdf'])
  async addDocument(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('code', new ZodPipe(lowerCode)) code: string,
    @Req() request: IncomingMessage,
  ) {
    return this.cases.addDocument(actor, id, code, await readFile(request));
  }

  /** Relance un envoi en échec vers l'administration. */
  @Post(':id/transmission/retry')
  @Roles('agency_admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  retry(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.cases.retryTransmission(actor, id);
  }
}
