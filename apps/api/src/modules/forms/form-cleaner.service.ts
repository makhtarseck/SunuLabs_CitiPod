import { Injectable } from '@nestjs/common';
import { PeriodicTask } from '../../common/periodic-task.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';

/** Supprime les saisies d'une session terminée, sauf si elles appartiennent à un dossier. */
@Injectable()
export class FormCleaner extends PeriodicTask {
  constructor(private readonly db: ScopedDatabase) {
    super(60_000, 60_000);
  }

  async run(): Promise<void> {
    // Valeurs et historique partent avec le formulaire.
    await this.db.asSystem((tx) =>
      tx.formInstance.deleteMany({
        where: { caseId: null, OR: [{ sessionId: null }, { session: { endedAt: { not: null } } }] },
      }),
    );
  }
}
