/** Captures emails instead of queueing them in Redis (imports nothing from the app). */
import type * as Queues from '@/jobs/queues';

/** Emails "sent" in this test file (the job data the worker would get). */
export const sentEmails: {
  emailLogId: string;
  props: Record<string, unknown>;
  attachments?: unknown[];
}[] = [];
/** Billing jobs queued in this test file. */
export const queuedBilling: { documentId: string; kind: string }[] = [];

export function mockEmailQueue(actual: typeof Queues): typeof Queues {
  return {
    ...actual,
    enqueueEmail: (data: { emailLogId: string; props: Record<string, unknown> }) => {
      sentEmails.push(data);
      return Promise.resolve(`email-${data.emailLogId}`);
    },
    enqueueBilling: (data: { documentId: string; kind: string }) => {
      queuedBilling.push(data);
      return Promise.resolve(`${data.kind}-${data.documentId}`);
    },
  };
}
