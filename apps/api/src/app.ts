import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import { env, type Env } from '@/config/env';
import { logger } from '@/lib/logger';
import { createErrorHandler } from '@/middleware/errorHandler';
import { notFound } from '@/middleware/notFound';
import { requestId } from '@/middleware/requestId';
import { healthRouter } from '@/modules/health/health.routes';
import { createApiRouter } from '@/routes';

export type AppEnv = Env['APP_ENV'];

export interface AppOptions {
  appEnv?: AppEnv;
  corsOrigins?: readonly string[];
  /** Extra routes mounted before the 404 handler (used by tests). */
  configure?: (app: Express) => void;
}

/** Builds the Express app without listening, so tests can call it directly. */
export function createApp(options: AppOptions = {}): Express {
  const appEnv = options.appEnv ?? env.APP_ENV;
  const allowedOrigins = new Set(options.corsOrigins ?? env.CORS_ORIGINS);
  const app = express();

  // 1. Real client IP behind Render / Cloudflare
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  // 2. Request ID
  app.use(requestId);
  // 3. Request logging (skips /health)
  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => (res as express.Response).locals.requestId,
      autoLogging: { ignore: (req) => req.url === '/health' },
      customProps: (_req, res) => ({ requestId: (res as express.Response).locals.requestId }),
    }),
  );
  // 4–8. Security headers, CORS, compression, body and cookie parsing
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, origin === undefined || allowedOrigins.has(origin));
      },
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // 9. Routes
  app.use(healthRouter);
  app.use('/api/v1', createApiRouter(appEnv));
  options.configure?.(app);

  // 10–11. 404 and errors
  app.use(notFound);
  app.use(createErrorHandler({ exposeInternal: appEnv === 'local' || appEnv === 'test' }));

  return app;
}
