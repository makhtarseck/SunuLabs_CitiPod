import type { HealthDependency, Readiness } from '@citipod/shared';
import { Controller, Get, HttpStatus, Logger, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator.js';
import { PrismaService } from '../database/prisma.service.js';
import { RedisService } from '../database/redis.service.js';
import { StorageService } from '../storage/storage.service.js';

const CHECK_TIMEOUT_MS = 4_000;

@ApiTags('santé')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
  ) {}

  /** Le processus répond. Ne teste aucune dépendance, pour ne pas provoquer de redémarrages inutiles. */
  @Get('live')
  @ApiOkResponse()
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOkResponse()
  @ApiServiceUnavailableResponse()
  async ready(@Res({ passthrough: true }) response: Response): Promise<Readiness> {
    const [postgres, redis, s3] = await Promise.all([
      this.check('postgres', () => this.prisma.ping()),
      this.check('redis', () => this.redis.ping()),
      this.check('s3', () => this.storage.ping()),
    ]);
    const healthy = [postgres, redis, s3].every((status) => status === 'up');
    response.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: healthy ? 'ok' : 'error', checks: { postgres, redis, s3 } };
  }

  /** La cause va dans les journaux, jamais dans la réponse publique. */
  private async check(name: HealthDependency, ping: () => Promise<void>): Promise<'up' | 'down'> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        ping(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('délai dépassé')), CHECK_TIMEOUT_MS);
        }),
      ]);
      return 'up';
    } catch (error) {
      this.logger.warn(`${name} indisponible (${error instanceof Error ? error.name : 'erreur'})`);
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
