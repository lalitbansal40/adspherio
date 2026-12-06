import { z } from 'zod';

/**
 * VITE_ values are PUBLIC: they are built into the browser bundle.
 * Never put secrets here.
 */
const webEnvSchema = z.object({
  /** API origin, e.g. https://api.adspherio.com. Empty = same origin (local dev proxy). */
  VITE_API_URL: z
    .string()
    .default('')
    .refine(
      (value) => value === '' || /^https?:\/\/[^/]+$/.test(value),
      'Must be an origin without a path',
    ),
  VITE_APP_ENV: z.enum(['local', 'test', 'staging', 'production']).default('local'),
  VITE_SENTRY_DSN: z.string().optional().default(''),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export function parseWebEnv(source: Record<string, unknown>): WebEnv {
  return webEnvSchema.parse(source);
}

export const webEnv: WebEnv = parseWebEnv(import.meta.env);
