import { UnrecoverableError, type Job } from 'bullmq';

import { CONVERSION_ATTEMPTS, conversionsJobSchema } from '../queues';

/** One conversion call (CNV-02). Retries while the ad click is still on its way. */
export async function processConversionsJob(job: Job): Promise<unknown> {
  const parsed = conversionsJobSchema.safeParse(job.data);
  if (!parsed.success) throw new UnrecoverableError('invalid conversions job');
  const { processConversion } = await import('@/modules/conversions/conversion.processor');
  // attemptsMade counts the tries before this one.
  // Jobs queued before the nonce existed dedupe on the job id, which also stays the same on retries.
  const data = parsed.data.nonce ? parsed.data : { ...parsed.data, nonce: `job-${String(job.id)}` };
  return processConversion(data, {
    lastAttempt: job.attemptsMade + 1 >= CONVERSION_ATTEMPTS,
  });
}
