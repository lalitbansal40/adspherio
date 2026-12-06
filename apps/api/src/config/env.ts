/**
 * The ONLY file allowed to read `process.env` (enforced by ESLint).
 *
 * Variables are added by the task that first needs them:
 * - FND-06: REDIS_URL, BULL_BOARD_USER, BULL_BOARD_PASSWORD
 * - FND-07: S3_* variables, PUBLIC_ASSETS_URL
 * - FND-08: EMAIL_PROVIDER, EMAIL_FROM, SMTP_HOST, SMTP_PORT, RESEND_API_KEY, SUPPORT_EMAIL, SUPPORT_PHONE
 * - FND-11: SENTRY_DSN, METRICS_TOKEN, GIT_SHA, HEARTBEAT_URL
 * - AUTH:   JWT / session secrets
 * - WAL:    Razorpay keys
 * - GEO:    MaxMind licence key
 * Rule: every new variable goes into this schema AND apps/api/.env.example in the same commit.
 */
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(['local', 'test', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PUBLIC_URL: z.url(),
  WEB_APP_URL: z.url(),
  CORS_ORIGINS: z
    .string()
    .min(1)
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url()).min(1)),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'must be a mongodb:// or mongodb+srv:// URI'),
});

export type Env = z.infer<typeof envSchema>;

/** Parses an env-like object. Returns the typed env or a list of problems (names + reasons, never values). */
export function parseEnv(
  source: Record<string, string | undefined>,
): { ok: true; env: Env } | { ok: false; problems: string[] } {
  const result = envSchema.safeParse(source);
  if (result.success) return { ok: true, env: Object.freeze(result.data) };
  const problems = result.error.issues.map(
    (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
  );
  return { ok: false, problems };
}

function loadEnv(): Env {
  const result = parseEnv(process.env);
  if (!result.ok) {
    // Logger depends on env, so print directly here.
    // eslint-disable-next-line no-console
    console.error(
      'Invalid environment configuration:\n' + result.problems.map((p) => `  - ${p}`).join('\n'),
    );
    process.exit(1);
  }
  return result.env;
}

export const env: Env = loadEnv();
