import type { Queue } from 'bullmq';

import { logger } from '@/lib/logger';

import { QUEUE, SYSTEM_JOB, getQueue } from './queues';

/** Every repeating job. Later tasks add the daily budget reset, campaign start/end, rollups... */
export const SCHEDULES = [
  {
    id: SYSTEM_JOB.heartbeat,
    queue: QUEUE.system,
    pattern: '*/5 * * * *', // every 5 minutes
    jobName: SYSTEM_JOB.heartbeat,
    data: {},
  },
  {
    id: SYSTEM_JOB.sitesReverify,
    queue: QUEUE.system,
    pattern: '0 3 * * 1', // Mondays 03:00 IST
    jobName: SYSTEM_JOB.sitesReverify,
    data: {},
  },
  {
    id: SYSTEM_JOB.campaignsTick,
    queue: QUEUE.system,
    pattern: '* * * * *', // every minute
    jobName: SYSTEM_JOB.campaignsTick,
    data: {},
  },
  {
    id: SYSTEM_JOB.campaignsDailyReset,
    queue: QUEUE.system,
    pattern: '0 0 * * *', // 00:00 IST
    jobName: SYSTEM_JOB.campaignsDailyReset,
    data: {},
  },
  {
    id: SYSTEM_JOB.geoipRefresh,
    queue: QUEUE.system,
    pattern: '0 4 * * 3', // Wednesdays 04:00 IST (MaxMind publishes on Tuesdays)
    jobName: SYSTEM_JOB.geoipRefresh,
    data: {},
  },
] as const;

export const SCHEDULER_TZ = 'Asia/Kolkata';

/**
 * Registers (or updates) every schedule. `upsertJobScheduler` is idempotent, so calling this at
 * every worker start never creates duplicates.
 */
export async function registerSchedules(
  queueFor: (name: (typeof SCHEDULES)[number]['queue']) => Queue = getQueue,
): Promise<void> {
  for (const schedule of SCHEDULES) {
    await queueFor(schedule.queue).upsertJobScheduler(
      schedule.id,
      { pattern: schedule.pattern, tz: SCHEDULER_TZ },
      { name: schedule.jobName, data: schedule.data },
    );
    logger.info(
      { id: schedule.id, pattern: schedule.pattern, tz: SCHEDULER_TZ },
      'schedule registered',
    );
  }
}
