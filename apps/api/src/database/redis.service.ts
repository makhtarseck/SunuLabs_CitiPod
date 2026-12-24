import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly clients: Redis[] = [];
  readonly client: Redis;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.client = this.createClient();
  }

  /** Connexion supplémentaire (un abonné Redis ne peut rien faire d'autre), fermée à l'arrêt. */
  createClient(): Redis {
    const client = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: 1 });
    client.on('error', (error: Error) => this.logger.warn(`Redis : ${error.message}`));
    this.clients.push(client);
    return client;
  }

  async ping(): Promise<void> {
    await this.client.ping();
  }

  onModuleDestroy(): void {
    for (const client of this.clients) client.disconnect();
  }
}
