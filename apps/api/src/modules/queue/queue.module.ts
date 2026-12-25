import { Module } from '@nestjs/common';
import { SessionsModule } from '../sessions/sessions.module.js';
import { QueuesController } from './queues.controller.js';
import { QueuesService } from './queues.service.js';

/** Suivi et ouverture des files d'attente (§4.4). L'affectation est dans le moteur de sessions. */
@Module({
  imports: [SessionsModule],
  controllers: [QueuesController],
  providers: [QueuesService],
})
export class QueueModule {}
