import { Global, Module } from '@nestjs/common';
import { StorageService } from '../storage/storage.service.js';
import { PrismaService } from './prisma.service.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  providers: [PrismaService, RedisService, StorageService],
  exports: [PrismaService, RedisService, StorageService],
})
export class InfrastructureModule {}
