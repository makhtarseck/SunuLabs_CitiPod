import { Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway.js';
import { TerminalPresence } from './terminal-presence.service.js';

@Module({ providers: [RealtimeGateway, TerminalPresence], exports: [RealtimeGateway] })
export class RealtimeModule {}
