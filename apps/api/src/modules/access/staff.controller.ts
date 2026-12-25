import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { Roles } from '../../auth/roles.decorator.js';
import { ApiZodBody, ApiZodQuery, ZodPipe } from '../../common/zod.js';
import {
  type CreateStaff,
  createStaffSchema,
  type ListStaff,
  listStaffSchema,
  StaffService,
  type UpdateStaff,
  updateStaffSchema,
} from './staff.service.js';

@ApiTags('personnel')
@ApiBearerAuth()
@Roles('super_admin', 'agency_admin')
@Controller('v1/staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @ApiZodQuery(listStaffSchema)
  list(@CurrentActor() actor: Actor, @Query(new ZodPipe(listStaffSchema)) query: ListStaff) {
    return this.staff.list(actor, query);
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.staff.get(actor, id);
  }

  /** Renvoie un mot de passe provisoire, affiché une seule fois. */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiZodBody(createStaffSchema)
  create(@CurrentActor() actor: Actor, @Body(new ZodPipe(createStaffSchema)) input: CreateStaff) {
    return this.staff.create(actor, input);
  }

  @Patch(':id')
  @ApiZodBody(updateStaffSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateStaffSchema)) input: UpdateStaff,
  ) {
    return this.staff.update(actor, id, input);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  resetPassword(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.staff.resetPassword(actor, id);
  }
}
