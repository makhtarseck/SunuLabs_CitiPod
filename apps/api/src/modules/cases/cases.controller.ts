import type { IncomingMessage } from 'node:http';
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES } from '@citipod/shared';
import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import { Attachments, type StoredFile } from './attachments.service.js';
import {
  CasesService,
  type ListCases,
  listCasesSchema,
  type MoveCase,
  moveCaseSchema,
} from './cases.service.js';
import { referenceSchema, SessionCases, submitSchema } from './session-cases.service.js';

type Reference = z.infer<typeof referenceSchema>;

/** Fichier envoyé tel quel dans le corps de la requête. */
const ApiFileBody = () =>
  applyDecorators(
    ApiConsumes(...ATTACHMENT_TYPES),
    ApiBody({ schema: { type: 'string', format: 'binary' } }),
  );

/** Fichier personnel : jamais gardé en cache, et téléchargé plutôt qu'ouvert dans la page. */
const Download = (...types: string[]) =>
  applyDecorators(ApiProduces(...types), Header('Cache-Control', 'no-store'));

const stream = ({ content, contentType, name }: StoredFile) =>
  new StreamableFile(content, {
    type: contentType,
    disposition: `attachment; filename="${name}"`,
    length: content.length,
  });

/** Lu ici, et non par un intergiciel : l'identité est déjà contrôlée quand le fichier est reçu. */
async function readFile(request: IncomingMessage): Promise<Buffer> {
  const tooLarge = () => new PayloadTooLargeException('Dix mégaoctets au plus');
  if (Number(request.headers['content-length'] ?? 0) > MAX_ATTACHMENT_BYTES) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_ATTACHMENT_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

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
}
