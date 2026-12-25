import { Module } from '@nestjs/common';
import { VideoModule } from '../video/video.module.js';
import { MonitoringController } from './monitoring.controller.js';
import { MonitoringService } from './monitoring.service.js';

/** Supervision des bornes et services, activité et statistiques (§4.15). */
@Module({
  imports: [VideoModule],
  controllers: [MonitoringController],
  providers: [MonitoringService],
})
export class MonitoringModule {}
