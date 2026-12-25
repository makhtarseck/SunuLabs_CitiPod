import { Injectable } from '@nestjs/common';
import { PeriodicTask } from '../../common/periodic-task.js';
import { CommandsService } from './commands.service.js';

/** Fait expirer les commandes restées sans réponse. */
@Injectable()
export class CommandClock extends PeriodicTask {
  constructor(private readonly commands: CommandsService) {
    super(5_000, 5_000);
  }

  run(): Promise<void> {
    return this.commands.expireAll();
  }
}
