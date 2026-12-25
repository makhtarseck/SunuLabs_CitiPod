import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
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
import {
  confirmSchema,
  holderSchema,
  openFormSchema,
  SessionForms,
  validateSchema,
  writeSchema,
} from './session-forms.service.js';
import {
  type CreateTemplate,
  createTemplateSchema,
  draftSchema,
  type ListTemplates,
  listTemplatesSchema,
  TemplatesService,
} from './templates.service.js';

type Write = z.infer<typeof writeSchema>;

/** Modèles de formulaires et leurs versions. */
@ApiTags('formulaires')
@ApiBearerAuth()
@Roles('super_admin', 'agency_admin')
@Controller('v1/forms')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @ApiZodQuery(listTemplatesSchema)
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(listTemplatesSchema)) query: ListTemplates,
  ) {
    return this.templates.list(actor, query);
  }

  @Post()
  @ApiZodBody(createTemplateSchema)
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(createTemplateSchema)) input: CreateTemplate,
  ) {
    return this.templates.create(actor, input);
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.get(actor, id);
  }

  @Get(':id/versions/:version')
  version(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.templates.version(actor, id, version);
  }

  /** Enregistre le brouillon, sans effet sur la version en service. */
  @Put(':id/draft')
  @ApiZodBody(draftSchema)
  saveDraft(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(draftSchema)) { definition }: z.infer<typeof draftSchema>,
  ) {
    return this.templates.saveDraft(actor, id, definition);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  publish(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.publish(actor, id);
  }
}

/** Formulaire partagé, côté citoyen. */
@ApiTags('session de la borne')
@ApiBearerAuth()
@AllowTerminal()
@Controller('v1/terminal/session/form')
export class TerminalFormController {
  constructor(private readonly forms: SessionForms) {}

  @Get()
  view(@CurrentActor() actor: Actor) {
    return this.forms.view(actor, 'terminal');
  }

  @Put('values')
  @ApiZodBody(writeSchema)
  write(@CurrentActor() actor: Actor, @Body(new ZodPipe(writeSchema)) { changes }: Write) {
    return this.forms.write(actor, 'terminal', changes);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(confirmSchema)
  confirm(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(confirmSchema)) { revision }: z.infer<typeof confirmSchema>,
  ): Promise<void> {
    return this.forms.confirm(actor, revision);
  }

  /** Confirme des valeurs lues ou entendues, après relecture. */
  @Post('validate')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(validateSchema)
  validate(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(validateSchema)) { fields }: z.infer<typeof validateSchema>,
  ) {
    return this.forms.validate(actor, 'terminal', fields);
  }

  /** Le citoyen demande une correction au lieu de confirmer. */
  @Post('edit')
  @HttpCode(HttpStatus.NO_CONTENT)
  edit(@CurrentActor() actor: Actor): Promise<void> {
    return this.forms.edit(actor, 'terminal');
  }
}

/** Formulaire partagé, côté opérateur, et en lecture seule pour un collègue invité. */
@ApiTags('opérateur')
@ApiBearerAuth()
@Roles('operator')
@Controller('v1/operator')
export class OperatorFormController {
  constructor(private readonly forms: SessionForms) {}

  @Get('session/forms')
  available(@CurrentActor() actor: Actor) {
    return this.forms.available(actor);
  }

  @Get('session/form')
  view(@CurrentActor() actor: Actor) {
    return this.forms.view(actor, 'operator');
  }

  @Get('invitation/form')
  viewAsGuest(@CurrentActor() actor: Actor) {
    return this.forms.view(actor, 'guest');
  }

  @Post('session/form')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(openFormSchema)
  open(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(openFormSchema)) { templateId }: z.infer<typeof openFormSchema>,
  ) {
    return this.forms.open(actor, templateId);
  }

  @Put('session/form/values')
  @ApiZodBody(writeSchema)
  write(@CurrentActor() actor: Actor, @Body(new ZodPipe(writeSchema)) { changes }: Write) {
    return this.forms.write(actor, 'operator', changes);
  }

  /** Confirme des valeurs lues ou entendues, après relecture. */
  @Post('session/form/validate')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(validateSchema)
  validate(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(validateSchema)) { fields }: z.infer<typeof validateSchema>,
  ) {
    return this.forms.validate(actor, 'operator', fields);
  }

  /** Prend le contrôle de la saisie, ou le rend au citoyen. */
  @Put('session/form/holder')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(holderSchema)
  setHolder(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(holderSchema)) { holder }: z.infer<typeof holderSchema>,
  ): Promise<void> {
    return this.forms.setHolder(actor, holder);
  }

  @Get('session/form/history')
  history(@CurrentActor() actor: Actor) {
    return this.forms.history(actor);
  }

  @Post('session/form/review')
  @HttpCode(HttpStatus.NO_CONTENT)
  review(@CurrentActor() actor: Actor): Promise<void> {
    return this.forms.review(actor);
  }

  @Post('session/form/request-confirmation')
  @HttpCode(HttpStatus.NO_CONTENT)
  requestConfirmation(@CurrentActor() actor: Actor): Promise<void> {
    return this.forms.requestConfirmation(actor);
  }

  @Post('session/form/edit')
  @HttpCode(HttpStatus.NO_CONTENT)
  edit(@CurrentActor() actor: Actor): Promise<void> {
    return this.forms.edit(actor, 'operator');
  }
}
