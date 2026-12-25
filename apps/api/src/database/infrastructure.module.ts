import { Global, Module } from '@nestjs/common';
import { StorageService } from '../storage/storage.service.js';
import { PrismaService } from './prisma.service.js';
import { RedisService } from './redis.service.js';
import { ScopedDatabase } from './scoped-database.service.js';

@Global()
@Module({
  providers: [PrismaService, ScopedDatabase, RedisService, StorageService],
  exports: [PrismaService, ScopedDatabase, RedisService, StorageService],
})
export class InfrastructureModule {}
