import { Body, Controller, Get, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { type Actor, CurrentActor } from '../../auth/principal.js';
import { Roles } from '../../auth/roles.decorator.js';
import { ApiZodBody, ZodPipe } from '../../common/zod.js';
import { QueuesService, updateQueueSchema } from './queues.service.js';

@ApiTags('files d’attente')
@ApiBearerAuth()
@Controller('v1/queues')
export class QueuesController {
  constructor(private readonly queues: QueuesService) {}

  @Get()
  @Roles('super_admin', 'agency_admin', 'supervisor', 'operator')
  overview(@CurrentActor() actor: Actor) {
    return this.queues.overview(actor);
  }

  @Patch(':id')
  @Roles('super_admin', 'agency_admin', 'supervisor')
  @ApiZodBody(updateQueueSchema)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateQueueSchema)) input: z.infer<typeof updateQueueSchema>,
  ) {
    return this.queues.update(actor, id, input);
  }
}
