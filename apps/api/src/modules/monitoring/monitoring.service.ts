import { type PlatformService, STATISTICS_MAX_DAYS, TERMINAL_ISSUES } from '@citipod/shared';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '#prisma/client.js';
import { type Actor, isPlatformAdmin, type Principal } from '../../auth/principal.js';
import { ENV, type Env } from '../../config/env.js';
import { PrismaService } from '../../database/prisma.service.js';
import { RedisService } from '../../database/redis.service.js';
import { ScopedDatabase } from '../../database/scoped-database.service.js';
import { HEARTBEAT_KEY } from '../../jobs/heartbeat.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { VideoServer } from '../video/video-server.service.js';
import { issuesOf } from './terminal-health.js';

const CHECK_TIMEOUT_MS = 3_000;
const DAY_MS = 24 * 3_600_000;

const day = z.iso.date();
export const statisticsQuery = z.object({
  /** Premier et dernier jour, inclus. Par défaut : les trente derniers jours. */
  from: day.optional(),
  to: day.optional(),
  serviceId: z.uuid().optional(),
});
export const statisticsSchema = statisticsQuery
  .transform(({ from, to, ...rest }) => {
    // Le Sénégal est à l'heure UTC toute l'année : un jour UTC est un jour local.
    const last = to ?? new Date().toISOString().slice(0, 10);
    const first = from ?? new Date(Date.parse(last) - 29 * DAY_MS).toISOString().slice(0, 10);
    return { ...rest, from: first, to: last };
  })
  .refine(({ from, to }) => from <= to, { path: ['from'], message: 'doit précéder la fin' })
  .refine(({ from, to }) => (Date.parse(to) - Date.parse(from)) / DAY_MS < STATISTICS_MAX_DAYS, {
    path: ['from'],
    message: 'un an au plus',
  });
export type Statistics = z.infer<typeof statisticsSchema>;

export const terminalHealthSchema = z.object({
  issue: z.enum([...TERMINAL_ISSUES, 'any']).optional(),
});

interface SessionRow {
  grouping: number;
  day: string | null;
  serviceId: string | null;
  total: number;
  assisted: number;
  abandoned: number;
  waitSeconds: number | null;
  durationSeconds: number | null;
}

/** Valeurs de `grouping()` : un bit à 1 pour chaque colonne regroupée. */
const BY = { total: 3, day: 1, service: 2 } as const;

const figures = ({ total, assisted, abandoned, waitSeconds, durationSeconds }: SessionRow) => ({
  total,
  assisted,
  abandoned,
  averageWaitSeconds: waitSeconds === null ? null : Math.round(waitSeconds),
  averageDurationSeconds: durationSeconds === null ? null : Math.round(durationSeconds),
});

/** Supervision (§4.15). Des nombres et des états techniques : aucune donnée d'un citoyen. */
@Injectable()
export class MonitoringService {
  constructor(
    private readonly db: ScopedDatabase,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly video: VideoServer,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Services dont dépend la plateforme, avec leur temps de réponse. */
  async services() {
    const checks: Record<PlatformService, () => Promise<unknown>> = {
      postgres: () => this.prisma.ping(),
      redis: () => this.redis.ping(),
      storage: () => this.storage.ping(),
      worker: async () => {
        if (!(await this.redis.client.exists(HEARTBEAT_KEY))) throw new Error('sans nouvelles');
      },
      keycloak: () => reach(this.env.KEYCLOAK_JWKS_URL),
      video: () => this.video.assertAvailable(),
      ocr: () => reach(`${this.env.OCR_URL}/health`),
      voice: () => reach(`${this.env.VOICE_URL}/health`),
    };
    const results = await Promise.all(
      Object.entries(checks).map(async ([name, check]) => {
        const start = performance.now();
        const up = await within(check()).then(
          () => true,
          () => false,
        );
        return [name, { up, responseMs: Math.round(performance.now() - start) }] as const;
      }),
    );
    return Object.fromEntries(results);
  }

  /** État de chaque borne en service. Les bornes sont partagées entre administrations. */
  async terminals({ issue }: z.infer<typeof terminalHealthSchema>) {
    const now = new Date();
    const rows = await this.db.asSystem((tx) =>
      tx.terminal.findMany({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          status: true,
          lastSeenAt: true,
          agentSeenAt: true,
          agentVersion: true,
          center: { select: { id: true, name: true, city: true } },
          peripherals: {
            select: { type: true, label: true, status: true },
            orderBy: { label: 'asc' },
          },
          sessions: { where: { endedAt: null }, select: { id: true }, take: 1 },
        },
        orderBy: { code: 'asc' },
      }),
    );
    const terminals = rows.map(({ sessions, ...terminal }) => ({
      ...terminal,
      inUse: sessions.length > 0,
      issues: issuesOf(terminal, now),
    }));
    const failedCommands = await this.db.asSystem((tx) =>
      tx.deviceCommand.groupBy({
        by: ['terminalId'],
        where: {
          createdAt: { gte: new Date(now.getTime() - DAY_MS) },
          status: { in: ['FAILED', 'DEVICE_UNAVAILABLE', 'EXPIRED'] },
        },
        _count: true,
      }),
    );
    const failures = new Map(failedCommands.map((item) => [item.terminalId, item._count]));
    return {
      total: terminals.length,
      online: terminals.filter((item) => !item.issues.includes('OFFLINE')).length,
      inMaintenance: terminals.filter((item) => item.status === 'MAINTENANCE').length,
      withIssues: terminals.filter((item) => item.issues.length > 0).length,
      items: terminals
        .filter(
          (item) =>
            !issue || (issue === 'any' ? item.issues.length > 0 : item.issues.includes(issue)),
        )
        .map((item) => ({ ...item, failedCommands24h: failures.get(item.id) ?? 0 })),
    };
  }

  /** Ce qui se passe en ce moment, et ce qui attend une intervention. */
  activity({ principal }: Actor) {
    const scope = visible(principal);
    return this.db.asSystem(async (tx) => {
      const sessions = await tx.$queryRaw<{ state: string; count: number }[]>`
        SELECT "state"::text, count(*)::int AS count FROM "Session"
        WHERE "endedAt" IS NULL AND ${scope} GROUP BY 1 ORDER BY 1`;
      const cases = await tx.$queryRaw<{ status: string; count: number }[]>`
        SELECT "status"::text, count(*)::int AS count FROM "Case"
        WHERE "submittedAt" IS NOT NULL AND "status" <> 'CLOSED' AND ${scope}
        GROUP BY 1 ORDER BY 1`;
      const transmissions = await tx.$queryRaw<
        { status: string; count: number; retrying: number }[]
      >`
        SELECT "status"::text, count(*)::int AS count,
          (count(*) FILTER (WHERE "attempts" > 0))::int AS retrying
        FROM "Transmission"
        WHERE "status" <> 'DONE' AND "caseId" IN (SELECT "id" FROM "Case" WHERE ${scope})
        GROUP BY 1 ORDER BY 1`;
      return { sessions, cases, transmissions };
    });
  }

  /** Fréquentation et délais sur une période, au total, par jour et par service. */
  statistics({ principal }: Actor, { from, to, serviceId }: Statistics) {
    const scope = Prisma.sql`${visible(principal)}
      AND (${serviceId ?? null}::uuid IS NULL OR "serviceId" = ${serviceId ?? null}::uuid)`;
    const start = new Date(from);
    const end = new Date(Date.parse(to) + DAY_MS);
    return this.db.asSystem(async (tx) => {
      const rows = await tx.$queryRaw<SessionRow[]>`
        SELECT grouping("day", "serviceId")::int AS "grouping", to_char("day", 'YYYY-MM-DD') AS "day", "serviceId",
          count(*)::int AS "total",
          (count(*) FILTER (WHERE "connectedAt" IS NOT NULL))::int AS "assisted",
          (count(*) FILTER (WHERE "connectedAt" IS NULL AND "endedAt" IS NOT NULL))::int
            AS "abandoned",
          -- Après un transfert, la mise en file est postérieure au premier accueil : non mesurable.
          (avg(extract(epoch FROM "connectedAt" - "queuedAt"))
            FILTER (WHERE "connectedAt" >= "queuedAt"))::float AS "waitSeconds",
          avg(extract(epoch FROM "endedAt" - "connectedAt"))::float AS "durationSeconds"
        FROM (
          SELECT *, date_trunc('day', "createdAt" AT TIME ZONE 'UTC') AS "day" FROM "Session"
          WHERE "createdAt" >= ${start} AND "createdAt" < ${end} AND ${scope}
        ) s
        GROUP BY GROUPING SETS ((), ("day"), ("serviceId"))
        ORDER BY "day", "serviceId"`;
      const cases = await tx.$queryRaw<{ status: string; count: number }[]>`
        SELECT "status"::text, count(*)::int AS count FROM "Case"
        WHERE "submittedAt" >= ${start} AND "submittedAt" < ${end} AND ${scope}
        GROUP BY 1 ORDER BY 1`;
      const pick = (grouping: number) => rows.filter((row) => row.grouping === grouping);
      const [totals] = pick(BY.total);
      return {
        from,
        to,
        sessions: {
          ...figures(totals!),
          byDay: pick(BY.day).map((row) => ({ day: row.day, ...figures(row) })),
          // Sans service : assistance générale.
          byService: pick(BY.service).map((row) => ({ serviceId: row.serviceId, ...figures(row) })),
        },
        cases,
      };
    });
  }
}

/**
 * Données qu'une personne peut compter : toutes pour le super_admin, son administration, et pour un
 * superviseur les services où il est habilité. Les colonnes sont celles de Session et de Case.
 */
function visible(principal: Principal): Prisma.Sql {
  if (principal.kind !== 'staff') return Prisma.sql`false`;
  if (isPlatformAdmin(principal)) return Prisma.sql`true`;
  const own = principal.administrationId;
  const services = principal.roles.includes('supervisor') ? [...principal.serviceIds] : [];
  return Prisma.sql`("administrationId" = ${own}::uuid
    OR "serviceId" = ANY (${services}::uuid[]))`;
}

async function reach(url: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

async function within<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('délai dépassé')), CHECK_TIMEOUT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
