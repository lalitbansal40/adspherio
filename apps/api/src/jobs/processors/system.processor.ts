import { UnrecoverableError, type Job } from 'bullmq';

import { logger } from '@/lib/logger';

import { pingHeartbeat } from '../heartbeat';
import { SYSTEM_JOB, systemJobSchemas } from '../queues';

/** Handles every job on the `system` queue, by job name. */
export async function processSystemJob(
  job: Job,
  heartbeat: () => Promise<unknown> = pingHeartbeat,
): Promise<{ ok: true }> {
  switch (job.name) {
    case SYSTEM_JOB.heartbeat: {
      systemJobSchemas[SYSTEM_JOB.heartbeat].parse(job.data);
      logger.info({ jobId: job.id }, 'heartbeat');
      await heartbeat(); // Better Stack heartbeat monitor (HEARTBEAT_URL)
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
    case SYSTEM_JOB.sitesReverify: {
      systemJobSchemas[SYSTEM_JOB.sitesReverify].parse(job.data);
      const { reverifyAllSites } = await import('@/modules/sites/site.service');
      const result = await reverifyAllSites();
      logger.info({ jobId: job.id, ...result }, 'sites re-verified');
      return { ok: true };
    }
    case SYSTEM_JOB.campaignsTick: {
      systemJobSchemas[SYSTEM_JOB.campaignsTick].parse(job.data);
      const { campaignsTick } = await import('@/modules/campaigns/campaign.jobs');
      await campaignsTick();
      return { ok: true };
    }
    case SYSTEM_JOB.campaignsDailyReset: {
      systemJobSchemas[SYSTEM_JOB.campaignsDailyReset].parse(job.data);
      const { campaignsDailyReset } = await import('@/modules/campaigns/campaign.jobs');
      await campaignsDailyReset();
      return { ok: true };
    }
    case SYSTEM_JOB.geoipRefresh: {
      systemJobSchemas[SYSTEM_JOB.geoipRefresh].parse(job.data);
      const { downloadGeoipDatabase } = await import('@/modules/geo/geoip.download');
      await downloadGeoipDatabase();
      return { ok: true };
    }
    default:
      // Retrying cannot fix an unknown job name.
      throw new UnrecoverableError(`unknown system job "${job.name}"`);
  }
}
