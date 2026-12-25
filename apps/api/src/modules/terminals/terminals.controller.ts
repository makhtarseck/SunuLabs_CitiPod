import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { Roles } from '../../auth/roles.decorator.js';
import { type PageQuery, pageSchema } from '../../common/pagination.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import {
  activationSchema,
  type CreateCenter,
  createCenterSchema,
  type CreatePeripheral,
  createPeripheralSchema,
  type CreateTerminal,
  createTerminalSchema,
  type ListTerminals,
  listTerminalsSchema,
  maintenanceSchema,
  TerminalsService,
  type UpdateCenter,
  updateCenterSchema,
} from './terminals.service.js';

@ApiTags('centres')
@ApiBearerAuth()
@Controller('v1/centers')
export class CentersController {
  constructor(private readonly terminals: TerminalsService) {}

  @Get()
  @Roles('super_admin', 'agency_admin', 'technician')
  @ApiZodQuery(pageSchema)
  list(@CurrentActor() actor: Actor, @Query(new ZodPipe(pageSchema)) query: PageQuery) {
    return this.terminals.listCenters(actor, query);
  }

  @Post()
  @Roles('super_admin')
  @ApiZodBody(createCenterSchema)
  create(@CurrentActor() actor: Actor, @Body(new ZodPipe(createCenterSchema)) input: CreateCenter) {
    return this.terminals.createCenter(actor, input);
  }

  @Patch(':id')
  @Roles('super_admin')
  @ApiZodBody(updateCenterSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateCenterSchema)) input: UpdateCenter,
  ) {
    return this.terminals.updateCenter(actor, id, input);
  }
}

@ApiTags('bornes')
@ApiBearerAuth()
@Controller('v1/terminals')
export class TerminalsController {
  constructor(private readonly terminals: TerminalsService) {}

  @Get()
  @Roles('super_admin', 'agency_admin', 'technician')
  @ApiZodQuery(listTerminalsSchema)
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(listTerminalsSchema)) query: ListTerminals,
  ) {
    return this.terminals.list(actor, query);
  }

  @Get(':id')
  @Roles('super_admin', 'agency_admin', 'technician')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.terminals.get(actor, id);
  }

  /** Renvoie le secret de la borne, affiché une seule fois. */
  @Post()
  @Roles('super_admin')
  @Header('Cache-Control', 'no-store')
  @ApiZodBody(createTerminalSchema)
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(createTerminalSchema)) input: CreateTerminal,
  ) {
    return this.terminals.create(actor, input);
  }

  @Post(':id/rotate-secret')
  @Roles('super_admin')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  rotateSecret(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.terminals.rotateSecret(actor, id);
  }

  @Put(':id/activation')
  @Roles('super_admin')
  @ApiZodBody(activationSchema)
  setActive(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(activationSchema)) { isActive }: z.infer<typeof activationSchema>,
  ) {
    return this.terminals.setActive(actor, id, isActive);
  }

  @Put(':id/maintenance')
  @Roles('super_admin', 'technician')
  @ApiZodBody(maintenanceSchema)
  setMaintenance(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(maintenanceSchema)) { enabled }: z.infer<typeof maintenanceSchema>,
  ) {
    return this.terminals.setMaintenance(actor, id, enabled);
  }

  @Post(':id/peripherals')
  @Roles('super_admin', 'technician')
  @ApiZodBody(createPeripheralSchema)
  addPeripheral(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(createPeripheralSchema)) input: CreatePeripheral,
  ) {
    return this.terminals.addPeripheral(actor, id, input);
  }

  @Delete(':id/peripherals/:peripheralId')
  @Roles('super_admin', 'technician')
  @HttpCode(HttpStatus.NO_CONTENT)
  removePeripheral(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('peripheralId', ParseUUIDPipe) peripheralId: string,
  ): Promise<void> {
    return this.terminals.removePeripheral(actor, id, peripheralId);
  }
}
