import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { AuditModule } from '../audit/audit.module.js';
import type { Connector } from './connector.js';
import { SimulatedConnector } from './simulated.connector.js';
import { ACTIVE_CONNECTORS, Transmissions } from './transmissions.service.js';

/** Échanges avec les administrations (§4.13). Chargé par le worker, et non par l'API. */
@Module({
  imports: [AuditModule],
  providers: [
    {
      provide: ACTIVE_CONNECTORS,
      inject: [ENV],
      useFactory: (env: Env): Connector[] =>
        env.SIMULATED_CONNECTOR ? [new SimulatedConnector()] : [],
    },
    Transmissions,
  ],
})
export class ConnectorsModule {}
