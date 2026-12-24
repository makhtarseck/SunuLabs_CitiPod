import { z } from './zod.js';

export const HEALTH_DEPENDENCIES = ['postgres', 'redis', 's3'] as const;
export type HealthDependency = (typeof HEALTH_DEPENDENCIES)[number];

const dependencyStatus = z.enum(['up', 'down']);

export const readinessSchema = z.object({
  status: z.enum(['ok', 'error']),
  checks: z.object({
    postgres: dependencyStatus,
    redis: dependencyStatus,
    s3: dependencyStatus,
  }),
});
export type Readiness = z.infer<typeof readinessSchema>;
