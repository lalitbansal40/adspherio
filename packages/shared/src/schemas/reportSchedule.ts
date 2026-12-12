import { z } from 'zod';

import { emailSchema } from './common';
import { reportQuerySchema } from './report';

/** Scheduled email reports (RPX-04, plan 12 C15). */
export const REPORT_SCHEDULE_FREQUENCIES = ['daily', 'weekly'] as const;
export type ReportScheduleFrequency = (typeof REPORT_SCHEDULE_FREQUENCIES)[number];
export const REPORT_SCHEDULE_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type ReportScheduleFormat = (typeof REPORT_SCHEDULE_FORMATS)[number];

export const MAX_REPORT_SCHEDULES = 10;
export const MAX_SCHEDULE_RECIPIENTS = 5;
/** Paused after this many failed sends in a row. */
export const SCHEDULE_MAX_FAILURES = 3;
/** Files up to this size are attached; bigger ones are sent as a link. */
export const SCHEDULE_ATTACH_MAX_BYTES = 5 * 1024 * 1024;
/** Download links in report emails work this long. */
export const SCHEDULE_LINK_DAYS = 7;

/** The query of a schedule: the dates are replaced by yesterday or the last 7 days when sent. */
const scheduleQuerySchema = reportQuerySchema;

export const reportScheduleRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1, 'Enter a name').max(60),
    query: scheduleQuerySchema,
    frequency: z.enum(REPORT_SCHEDULE_FREQUENCIES),
    /** Weekly reports: ISO weekday, 1 = Monday … 7 = Sunday. */
    weekday: z.coerce.number().int().min(1).max(7).default(1),
    format: z.enum(REPORT_SCHEDULE_FORMATS).default('pdf'),
    recipients: z
      .array(emailSchema)
      .min(1, 'Add at least one email address')
      .max(MAX_SCHEDULE_RECIPIENTS, `Up to ${String(MAX_SCHEDULE_RECIPIENTS)} email addresses`),
  })
  .refine((input) => new Set(input.recipients).size === input.recipients.length, {
    path: ['recipients'],
    message: 'Each email address only once',
  });
export type ReportScheduleRequest = z.input<typeof reportScheduleRequestSchema>;

export interface ReportScheduleRecipientDto {
  email: string;
  /** Addresses other than the account email get reports only after they confirm. */
  confirmed: boolean;
  /**
   * Unconfirmed addresses only: true while a confirmation link sent to it still works; false when
   * none was sent (too many confirmation emails: saving again later sends it) or it expired.
   */
  confirmEmailSent?: boolean;
}

export interface ReportScheduleDto {
  id: string;
  name: string;
  query: z.output<typeof reportQuerySchema>;
  frequency: ReportScheduleFrequency;
  weekday: number;
  format: ReportScheduleFormat;
  recipients: ReportScheduleRecipientDto[];
  status: 'active' | 'paused';
  /** Why it was paused: by the user, or after repeated failures. */
  pausedReason: 'user' | 'failures' | null;
  lastSentAt: string | null;
  failures: number;
  createdAt: string;
}

/** The token from a confirm or unsubscribe link in a report email. */
export const reportLinkSchema = z.strictObject({
  token: z.string().min(20).max(600),
});
