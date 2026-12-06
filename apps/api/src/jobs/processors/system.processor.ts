import { UnrecoverableError, type Job } from 'bullmq';

import { logger } from '@/lib/logger';

import { SYSTEM_JOB, systemJobSchemas } from '../queues';

function handleSystemJob(job: Job): { ok: true } {
  switch (job.name) {
    case SYSTEM_JOB.heartbeat: {
      systemJobSchemas[SYSTEM_JOB.heartbeat].parse(job.data);
      logger.info({ jobId: job.id }, 'heartbeat');
      // TODO(FND-11): ping the Better Stack heartbeat URL (HEARTBEAT_URL) so a stopped worker alerts.
      return { ok: true };
    }
    case SYSTEM_JOB.test: {
      const data = systemJobSchemas[SYSTEM_JOB.test].parse(job.data);
      logger.info(
        { jobId: job.id, payload: data, attempt: job.attemptsStarted },
        'system.test job',
      );
      if (data.fail) throw new Error('system.test was asked to fail (payload.fail = true)');
      return { ok: true };
    }
    default:
      // Retrying cannot fix an unknown job name.
      throw new UnrecoverableError(`unknown system job "${job.name}"`);
  }
}

/** Handles every job on the `system` queue, by job name. */
export function processSystemJob(job: Job): Promise<{ ok: true }> {
  // A throw inside the executor becomes a rejected promise, which BullMQ counts as a failed attempt.
  return new Promise((resolve) => resolve(handleSystemJob(job)));
}
