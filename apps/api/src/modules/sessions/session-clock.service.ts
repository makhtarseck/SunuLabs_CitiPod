import { Injectable } from '@nestjs/common';
import { PeriodicTask } from '../../common/periodic-task.js';
import { SessionEngine } from './session-engine.service.js';
import { DELAYS } from './session-policy.js';

/**
 * Fait avancer les sessions dans le temps. Il tourne dans l'API, qui détient les connexions, et
 * peut tourner dans plusieurs instances à la fois.
 */
@Injectable()
export class SessionClock extends PeriodicTask {
  constructor(private readonly engine: SessionEngine) {
    // Au redémarrage, tout le monde paraît absent : on laisse le temps de se reconnecter.
    super(DELAYS.presence, 5_000);
  }

  protected run(): Promise<void> {
    return this.engine.sweep();
  }
}
