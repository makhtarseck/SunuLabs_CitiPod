import { Processor, WorkerHost } from '@nestjs/bullmq';
import { UnrecoverableError, type Job } from 'bullmq';
import { PING_JOB, SYSTEM_QUEUE } from './jobs.js';

/** File technique du socle : prouve que le worker consomme bien les tâches. */
@Processor(SYSTEM_QUEUE)
export class SystemProcessor extends WorkerHost {
  override async process(job: Job): Promise<{ pong: true }> {
    if (job.name !== PING_JOB) throw new UnrecoverableError(`Tâche inconnue : ${job.name}`);
    return { pong: true };
  }
}
