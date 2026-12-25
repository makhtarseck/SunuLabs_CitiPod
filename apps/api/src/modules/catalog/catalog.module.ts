import { Module } from '@nestjs/common';
import {
  AdministrationsController,
  CatalogController,
  ServicesController,
} from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

/** Administrations et catalogue des services administratifs (§4.3). */
@Module({
  controllers: [AdministrationsController, ServicesController, CatalogController],
  providers: [CatalogService],
})
export class CatalogModule {}
