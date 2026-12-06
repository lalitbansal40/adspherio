/**
 * Background worker process: runs queued jobs and registers repeating schedules.
 * Started next to the API (`pnpm dev` runs both; production runs `pnpm start:worker`).
 */
import type { Worker } from 'bullmq';

import { connectDb, disconnectDb } from '@/lib/db';
import { closeEmailProvider } from '@/lib/email';
import { useLoggerFor } from '@/lib/logger';
import { checkEvictionPolicy, closeRedis, getBullConnection, getRedis } from '@/lib/redis';

import { processors } from './jobs/processors';
import { closeQueues } from './jobs/queues';
import { registerSchedules } from './jobs/scheduler';
import { closeWorkers, startWorkers } from './jobs/workers';

const logger = useLoggerFor('worker');
const SHUTDOWN_TIMEOUT_MS = 10_000;
let workers: Worker[] = [];
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'worker shutting down (waiting for running jobs)');
  const force = setTimeout(() => {
    logger.error('worker shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  force.unref();

  try {
    await closeWorkers(workers);
    await closeQueues();
    await closeRedis();
    await closeEmailProvider();
    await disconnectDb();
    logger.info('worker shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'worker shutdown failed');
    process.exit(1);
  }
}

async function start(): Promise<void> {
  await connectDb();
  await checkEvictionPolicy(getRedis());
  workers = startWorkers({ connection: getBullConnection(), definitions: processors });
  await registerSchedules();
  logger.info({ queues: processors.map((p) => p.queue) }, 'worker started');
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
  logger.fatal({ err: error }, 'worker failed to start');
  process.exit(1);
});
