import { writeFile } from 'node:fs/promises';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { RedisService } from '../database/redis.service.js';

export const HEARTBEAT_KEY = 'citipod:worker:heartbeat';
export const HEARTBEAT_FILE = '/tmp/worker-heartbeat';
const INTERVAL_MS = 5_000;

/** Le worker n'a pas de port HTTP : le HEALTHCHECK Docker lit l'âge de ce fichier. */
@Injectable()
export class HeartbeatService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(HeartbeatService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly redis: RedisService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.beat();
    this.timer = setInterval(() => void this.beat(), INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async beat(): Promise<void> {
    try {
      // Lu par la supervision : la clé disparaît si le worker s'arrête.
      await this.redis.client.set(HEARTBEAT_KEY, '1', 'EX', 20);
      await writeFile(HEARTBEAT_FILE, String(Date.now()));
    } catch {
      this.logger.warn('Battement manqué : Redis injoignable');
    }
  }
}
