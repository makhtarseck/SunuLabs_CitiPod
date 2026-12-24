import { BullModule } from '@nestjs/bullmq';
import { ENV, type Env } from '../config/env.js';

export const SYSTEM_QUEUE = 'system';
export const PING_JOB = 'ping';

/** Connexion BullMQ, commune à l'API (dépôt de tâches) et au worker (traitement). */
export const bullRootModule = BullModule.forRootAsync({
  inject: [ENV],
  useFactory: (env: Env) => ({
    connection: { url: env.REDIS_URL, maxRetriesPerRequest: null },
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1_000 },
      removeOnComplete: 100,
      removeOnFail: 1_000,
    },
  }),
});
