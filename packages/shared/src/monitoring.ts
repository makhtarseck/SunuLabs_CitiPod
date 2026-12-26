import { PERIPHERAL_TYPES, TERMINAL_STATUSES } from './admin.js';
import { CASE_STATUSES, TRANSMISSION_STATUSES } from './cases.js';
import { SESSION_STATES } from './session.js';
import { z } from './zod.js';

const date = z.iso.datetime();
const count = z.number().int().nonnegative();

export const TERMINAL_ISSUES = [
  /** L'interface citoyen ne donne plus signe de vie. */
  'OFFLINE',
  /** Le Device Agent ne répond plus : aucun périphérique n'est utilisable. */
  'AGENT_OFFLINE',
  /** Au moins un périphérique est absent ou en panne. */
  'PERIPHERAL',
] as const;
export type TerminalIssue = (typeof TERMINAL_ISSUES)[number];

/** Services dont dépend la plateforme. */
export const PLATFORM_SERVICES = [
  'postgres',
  'redis',
  'storage',
  'worker',
  'keycloak',
  'video',
  'ocr',
  'voice',
] as const;
export type PlatformService = (typeof PLATFORM_SERVICES)[number];

export const platformHealthSchema = z.record(
  z.enum(PLATFORM_SERVICES),
  z.object({ up: z.boolean(), responseMs: count }),
);

export const fleetSchema = z.object({
  total: count,
  online: count,
  inMaintenance: count,
  withIssues: count,
  items: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      status: z.enum(TERMINAL_STATUSES),
      lastSeenAt: date.nullable(),
      agentSeenAt: date.nullable(),
      agentVersion: z.string().nullable(),
      center: z.object({ id: z.uuid(), name: z.string(), city: z.string().nullable() }),
      peripherals: z.array(
        z.object({
          type: z.enum(PERIPHERAL_TYPES),
          label: z.string(),
          status: z.enum(['READY', 'BUSY', 'UNAVAILABLE', 'ERROR']),
        }),
      ),
      inUse: z.boolean(),
      issues: z.array(z.enum(TERMINAL_ISSUES)),
      failedCommands24h: count,
    }),
  ),
});
export type FleetTerminal = z.infer<typeof fleetSchema>['items'][number];

/** Plus longue période que les statistiques acceptent, en jours. */
export const STATISTICS_MAX_DAYS = 366;

const casesByStatus = z.array(z.object({ status: z.enum(CASE_STATUSES), count }));

export const activitySchema = z.object({
  sessions: z.array(z.object({ state: z.enum(SESSION_STATES), count })),
  cases: casesByStatus,
  transmissions: z.array(
    z.object({ status: z.enum(TRANSMISSION_STATUSES), count, retrying: count }),
  ),
});

const figures = z.object({
  total: count,
  /** Reçues par un opérateur. */
  assisted: count,
  /** Terminées sans avoir été reçues. */
  abandoned: count,
  averageWaitSeconds: z.number().nullable(),
  averageDurationSeconds: z.number().nullable(),
});

export const statisticsViewSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  sessions: figures.extend({
    /** Les jours sans session n'y sont pas. */
    byDay: z.array(figures.extend({ day: z.iso.date() })),
    /** Sans service : assistance générale. */
    byService: z.array(figures.extend({ serviceId: z.uuid().nullable() })),
  }),
  cases: casesByStatus,
});
export type StatisticsView = z.infer<typeof statisticsViewSchema>;
