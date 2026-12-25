import { randomUUID } from 'node:crypto';
import type { Role } from '@citipod/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Actor } from '../../src/auth/principal.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ScopedDatabase } from '../../src/database/scoped-database.service.js';
import { PrismaClient } from '#prisma/client.js';
import { testEnv } from '../fixtures.js';

/** Connexion du propriétaire (préparation) et de l'API (rôle soumis aux politiques RLS). */
export function connect() {
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.OWNER_DATABASE_URL }),
  });
  const env = testEnv({ DATABASE_URL: process.env.DATABASE_URL ?? '' });
  const prisma = new PrismaService(env);
  return {
    owner,
    env,
    db: new ScopedDatabase(prisma),
    close: () => Promise.all([owner.$disconnect(), prisma.$disconnect()]),
  };
}

/** Auteur fictif. Son identifiant n'a pas besoin d'exister : l'audit n'a pas de clé étrangère. */
export function staffActor(
  role: Role,
  administrationId: string | null = null,
  userId: string = randomUUID(),
): Actor {
  return {
    requestId: 'requete-test',
    principal: {
      kind: 'staff',
      userId,
      roles: [role],
      administrationId,
      administrationIds: administrationId ? [administrationId] : [],
      serviceIds: [],
    },
  };
}

export const upper = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
export const lower = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;
