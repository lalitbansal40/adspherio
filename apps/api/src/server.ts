import type { Server } from 'node:http';

import { createApp } from '@/app';
import { env } from '@/config/env';
import { closeQueues } from '@/jobs/queues';
import { connectDb, disconnectDb } from '@/lib/db';
import { logger } from '@/lib/logger';
import { checkEvictionPolicy, closeRedis, getRedis, pingRedis } from '@/lib/redis';
import { registerReadinessCheck } from '@/modules/health/health.service';

const SHUTDOWN_TIMEOUT_MS = 10_000;
let server: Server | undefined;
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  const force = setTimeout(() => {
    logger.error('shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  force.unref();

  try {
    if (server) {
      const closing = new Promise<void>((resolve, reject) => {
        server?.close((error) => (error ? reject(error) : resolve()));
      });
      server.closeIdleConnections();
      await closing;
      logger.info('http server closed');
    }
    await closeQueues();
    await closeRedis();
    await disconnectDb();
    logger.info('shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

async function start(): Promise<void> {
  await connectDb();
  registerReadinessCheck('redis', () => pingRedis());
  void checkEvictionPolicy(getRedis());
  const app = createApp();
  server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, appEnv: env.APP_ENV }, `api listening on :${env.PORT}`);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled promise rejection');
  process.exit(1);
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'uncaught exception');
  process.exit(1);
});

start().catch((error: unknown) => {
  logger.fatal({ err: error }, 'api failed to start');
  process.exit(1);
});
