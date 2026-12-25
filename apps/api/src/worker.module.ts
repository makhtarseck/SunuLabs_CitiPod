import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { loggerParams } from './common/logging.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.js';
import { InfrastructureModule } from './database/infrastructure.module.js';
import { HeartbeatService } from './jobs/heartbeat.service.js';
import { bullRootModule, SYSTEM_QUEUE } from './jobs/jobs.js';
import { ConnectorsModule } from './modules/connectors/connectors.module.js';
import { SystemProcessor } from './jobs/system.processor.js';

@Module({})
export class WorkerModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot(loggerParams(env)),
        InfrastructureModule,
        bullRootModule,
        ConnectorsModule,
        BullModule.registerQueue({ name: SYSTEM_QUEUE }),
      ],
      providers: [SystemProcessor, HeartbeatService],
    };
  }
}
