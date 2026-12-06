import pino, { type Logger } from 'pino';

import { env } from '@/config/env';

/** Paths that must never appear in logs. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.secret',
  '*.pan',
  '*.accountNumber',
];

/** Creates a logger for a service ('api' or 'worker'). Pretty output only when running locally. */
export function createLogger(service: 'api' | 'worker'): Logger {
  const pretty = env.APP_ENV === 'local';
  return pino({
    level: env.LOG_LEVEL,
    base: { service, env: env.APP_ENV },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
          },
        }
      : {}),
  });
}

/** Default logger for the API process. */
export const logger = createLogger('api');
