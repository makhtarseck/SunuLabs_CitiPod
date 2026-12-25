import { type DynamicModule, Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module.js';
import { loggerParams } from './common/logging.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.js';
import { InfrastructureModule } from './database/infrastructure.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { HealthModule } from './health/health.module.js';
import { bullRootModule } from './jobs/jobs.js';
import { AccessModule } from './modules/access/access.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { CasesModule } from './modules/cases/cases.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { CommandsModule } from './modules/commands/commands.module.js';
import { ConnectorsModule } from './modules/connectors/connectors.module.js';
import { ExtractionModule } from './modules/extraction/extraction.module.js';
import { FormsModule } from './modules/forms/forms.module.js';
import { MonitoringModule } from './modules/monitoring/monitoring.module.js';
import { QueueModule } from './modules/queue/queue.module.js';
import { SessionsModule } from './modules/sessions/sessions.module.js';
import { TerminalsModule } from './modules/terminals/terminals.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot(loggerParams(env)),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }]),
        InfrastructureModule,
        bullRootModule,
        AuthModule,
        IdentityModule,
        HealthModule,
        RealtimeModule,
        SessionsModule,
        QueueModule,
        FormsModule,
        CasesModule,
        CatalogModule,
        TerminalsModule,
        CommandsModule,
        ExtractionModule,
        AccessModule,
        ConnectorsModule,
        MonitoringModule,
        AuditModule,
      ],
    };
  }
}
