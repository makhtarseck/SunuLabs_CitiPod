import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';

/** Tâche répétée, sans chevauchement : le délai court après la fin de la précédente. */
export abstract class PeriodicTask implements OnApplicationBootstrap, OnModuleDestroy {
  protected readonly logger = new Logger(this.constructor.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private failing = false;

  protected constructor(
    private readonly firstDelayMs: number,
    private readonly intervalMs: number,
  ) {}

  protected abstract run(): Promise<void>;

  onApplicationBootstrap(): void {
    this.schedule(this.firstDelayMs);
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
      await this.run();
      if (this.failing) this.logger.log('De nouveau opérationnel');
      this.failing = false;
    } catch (error) {
      // Une panne qui dure n'est signalée qu'une fois.
      if (!this.failing) this.logger.error(`Interrompu (${(error as Error).name})`);
      this.failing = true;
    }
    this.schedule(this.intervalMs);
  }
}
