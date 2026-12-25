import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { Roles } from '../../auth/roles.decorator.js';
import { ApiZodQuery, ZodPipe } from '../../common/zod.js';
import {
  MonitoringService,
  type Statistics,
  statisticsQuery,
  statisticsSchema,
  terminalHealthSchema,
} from './monitoring.service.js';

@ApiTags('supervision')
@ApiBearerAuth()
@Controller('v1/monitoring')
export class MonitoringController {
  constructor(private readonly monitoring: MonitoringService) {}

  @Get('services')
  @Roles('super_admin', 'technician')
  services() {
    return this.monitoring.services();
  }

  @Get('terminals')
  @Roles('super_admin', 'technician')
  @ApiZodQuery(terminalHealthSchema)
  terminals(@Query(new ZodPipe(terminalHealthSchema)) query: z.infer<typeof terminalHealthSchema>) {
    return this.monitoring.terminals(query);
  }

  @Get('activity')
  @Roles('super_admin', 'agency_admin', 'supervisor')
  activity(@CurrentActor() actor: Actor) {
    return this.monitoring.activity(actor);
  }

  @Get('statistics')
  @Roles('super_admin', 'agency_admin', 'supervisor')
  @ApiZodQuery(statisticsQuery)
  statistics(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(statisticsSchema)) query: Statistics,
  ) {
    return this.monitoring.statistics(actor, query);
  }
}
