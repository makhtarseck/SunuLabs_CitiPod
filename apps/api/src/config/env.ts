import { z } from 'zod';

function isOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}

const originList = z
  .string()
  .transform((value) => value.split(',').map((origin) => origin.trim()))
  .pipe(z.array(z.string().refine(isOrigin, 'origine invalide')).min(1));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(16),
  /** URL publique du realm : doit être égale à la revendication `iss` des jetons. */
  KEYCLOAK_ISSUER: z.url({ protocol: /^https?$/ }),
  /** URL des clés publiques, jointe depuis le réseau interne de Docker. */
  KEYCLOAK_JWKS_URL: z.url({ protocol: /^https?$/ }),
  KEYCLOAK_AUDIENCE: z.string().min(1),
  /** Compte de service de l'API pour gérer comptes et bornes dans Keycloak. */
  KEYCLOAK_TOKEN_URL: z.url({ protocol: /^https?$/ }),
  KEYCLOAK_ADMIN_URL: z.url({ protocol: /^https?$/ }),
  KEYCLOAK_API_CLIENT_ID: z.string().min(1),
  KEYCLOAK_API_CLIENT_SECRET: z.string().min(16),
  /** Client Keycloak de la console et du back-office. */
  KEYCLOAK_STAFF_CLIENT_ID: z.string().min(1),
  /** Signe les jetons courts de l'interface citoyen, connus de l'API seule. */
  KIOSK_TOKEN_SECRET: z.string().min(32),
  /** Serveur LiveKit (ou compatible) joint par l'API. */
  LIVEKIT_URL: z.url({ protocol: /^https?$/ }),
  /** Le même serveur, tel que le navigateur le joint. */
  LIVEKIT_PUBLIC_URL: z.url({ protocol: /^wss?$/ }),
  LIVEKIT_API_KEY: z.string().min(1),
  LIVEKIT_API_SECRET: z.string().min(32),
  /** Services d'IA : lecture de documents et voix. Interchangeables, à contrat égal. */
  OCR_URL: z.url({ protocol: /^https?$/ }),
  VOICE_URL: z.url({ protocol: /^https?$/ }),
  /** Administration fictive, pour les démonstrations. Interdite avec de vrais dossiers. */
  SIMULATED_CONNECTOR: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  CORS_ORIGINS: originList,
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
});

export type Env = z.infer<typeof envSchema>;

/** Jeton d'injection de la configuration validée. */
export const ENV = Symbol('ENV');

export class InvalidEnvError extends Error {}

/** Le message liste les variables en cause, jamais leur valeur : ce sont parfois des secrets. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const details = result.error.issues.map(
    (issue) =>
      `  - ${issue.path[0]?.toString() ?? '?'} : ${source[String(issue.path[0])] ? 'valeur invalide' : 'manquante'} (${issue.code})`,
  );
  throw new InvalidEnvError(`Configuration invalide :\n${[...new Set(details)].join('\n')}`);
}

/** Arrête immédiatement le processus si la configuration est invalide. */
export function loadEnvOrExit(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
