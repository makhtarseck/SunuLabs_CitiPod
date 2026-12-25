import { Injectable } from '@nestjs/common';
import type { Prisma } from '#prisma/client.js';
import { type AccessScope, scopeSettings } from './access-scope.js';
import { PrismaService } from './prisma.service.js';

export type Transaction = Prisma.TransactionClient;

/** Seul point d'accès aux données métier. PrismaService, sans périmètre, n'y voit aucune ligne. */
@Injectable()
export class ScopedDatabase {
  constructor(private readonly prisma: PrismaService) {}

  run<T>(scope: AccessScope, work: (tx: Transaction) => Promise<T>): Promise<T> {
    const { platform, administrations, terminal } = scopeSettings(scope);
    return this.prisma.$transaction(async (tx) => {
      // « true » : valeurs limitées à cette transaction, jamais laissées sur la connexion.
      await tx.$queryRaw`SELECT set_config('app.platform', ${platform}, true),
        set_config('app.administrations', ${administrations}, true),
        set_config('app.terminal', ${terminal}, true)`;
      return work(tx);
    });
  }

  /** Périmètre complet, réservé aux traitements internes : jamais avec une entrée non contrôlée. */
  asSystem<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.run({ kind: 'platform' }, work);
  }
}
