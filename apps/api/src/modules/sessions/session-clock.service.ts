import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { SessionEngine } from './session-engine.service.js';
import { DELAYS } from './session-policy.js';

const INTERVAL_MS = 5_000;

/**
 * Fait avancer les sessions dans le temps. Il tourne dans l'API, qui détient les connexions, et
 * peut tourner dans plusieurs instances à la fois.
 */
@Injectable()
export class SessionClock implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SessionClock.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(private readonly engine: SessionEngine) {}

  onApplicationBootstrap(): void {
    // Au redémarrage, tout le monde paraît absent : on laisse le temps de se reconnecter.
    this.schedule(DELAYS.presence);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(delay: number): void {
    if (!this.stopped) this.timer = setTimeout(() => void this.tick(), delay);
  }

  private async tick(): Promise<void> {
    try {
      await this.engine.sweep();
    } catch (error) {
      this.logger.error(`Suivi des sessions interrompu (${(error as Error).name})`);
    }
    this.schedule(INTERVAL_MS);
  }
}
