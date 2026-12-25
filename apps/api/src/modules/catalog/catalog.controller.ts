import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { AllowTerminal, Roles } from '../../auth/roles.decorator.js';
import { type PageQuery, pageSchema } from '../../common/pagination.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import {
  CatalogService,
  type CreateAdministration,
  createAdministrationSchema,
  type CreateService,
  createServiceSchema,
  type ListServices,
  listServicesSchema,
  type SearchCatalog,
  searchCatalogSchema,
  type UpdateAdministration,
  updateAdministrationSchema,
  type UpdateService,
  updateServiceSchema,
} from './catalog.service.js';

@ApiTags('administrations')
@ApiBearerAuth()
@Controller('v1/administrations')
export class AdministrationsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @Roles('super_admin', 'agency_admin', 'supervisor', 'operator')
  @ApiZodQuery(pageSchema)
  list(@CurrentActor() actor: Actor, @Query(new ZodPipe(pageSchema)) query: PageQuery) {
    return this.catalog.listAdministrations(actor, query);
  }

  @Post()
  @Roles('super_admin')
  @ApiZodBody(createAdministrationSchema)
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(createAdministrationSchema)) input: CreateAdministration,
  ) {
    return this.catalog.createAdministration(actor, input);
  }

  @Patch(':id')
  @Roles('super_admin')
  @ApiZodBody(updateAdministrationSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateAdministrationSchema)) input: UpdateAdministration,
  ) {
    return this.catalog.updateAdministration(actor, id, input);
  }
}

@ApiTags('services')
@ApiBearerAuth()
@Roles('super_admin', 'agency_admin')
@Controller('v1/services')
export class ServicesController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @ApiZodQuery(listServicesSchema)
  list(@CurrentActor() actor: Actor, @Query(new ZodPipe(listServicesSchema)) query: ListServices) {
    return this.catalog.listServices(actor, query);
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.getService(actor, id);
  }

  @Post()
  @ApiZodBody(createServiceSchema)
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(createServiceSchema)) input: CreateService,
  ) {
    return this.catalog.createService(actor, input);
  }

  @Patch(':id')
  @ApiZodBody(updateServiceSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateServiceSchema)) input: UpdateService,
  ) {
    return this.catalog.updateService(actor, id, input);
  }
}

/** Catalogue public de la borne : services actifs, traduits. */
@ApiTags('catalogue')
@ApiBearerAuth()
@Controller('v1/catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('services')
  @AllowTerminal()
  @Roles('super_admin', 'agency_admin', 'supervisor', 'operator')
  @ApiZodQuery(searchCatalogSchema)
  search(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(searchCatalogSchema)) query: SearchCatalog,
  ) {
    return this.catalog.search(actor, query);
  }
}
