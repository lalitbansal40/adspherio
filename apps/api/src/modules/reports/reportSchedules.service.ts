/**
 * Scheduled email reports (RPX-04, plan 12 C15). At 08:00 IST the due schedules are queued one
 * by one; each send runs the saved query for yesterday (daily) or the 7 days ending yesterday
 * (weekly), and emails the totals with the file attached (or linked when too big). Addresses
 * other than the account's own email get reports only after they confirm by a link. Every email
 * has a signed unsubscribe link. Three failed sends in a row pause the schedule.
 */
import { randomUUID } from 'node:crypto';

import {
  AccountStatus,
  MAX_REPORT_SCHEDULES,
  SCHEDULE_ATTACH_MAX_BYTES,
  SCHEDULE_LINK_DAYS,
  SCHEDULE_MAX_FAILURES,
  istDayKey,
  istDayOfWeek,
  reportQuerySchema,
  type ReportScheduleDto,
  type reportScheduleRequestSchema,
} from '@adspherio/shared';
import { Types, trusted } from 'mongoose';
import type { z } from 'zod';

import { env } from '@/config/env';
import { blindIndex } from '@/lib/crypto';
import { badRequest, notFound } from '@/lib/errors';
import { logger } from '@/lib/logger';
import type { RequestContext } from '@/lib/requestContext';
import { safeEqual } from '@/lib/safeEqual';
import { signedDownloadUrl } from '@/lib/storage';
import { audit } from '@/modules/audit/audit.service';
import { sendEmail } from '@/modules/email/email.service';
import { notify } from '@/modules/notifications/notification.service';
import { UserModel } from '@/modules/users/user.model';

import { accountName, buildFile, buildPdf, collectRows } from './export.service';
import { exportKey, putPrivateFile } from './export.storage';
import { pdfSummary } from './reportPdf';
import { ReportScheduleModel, type ReportSchedule } from './reportSchedule.model';
import { runReport, type ReportScope } from './reports.service';

type ScheduleInput = z.output<typeof reportScheduleRequestSchema>;
const oid = (id: string | Types.ObjectId) => new Types.ObjectId(id);
const DAY_MS = 86_400_000;

// ---------- Signed links ----------

export type LinkAction = 'confirm' | 'unsubscribe';
/** Confirmation links expire; unsubscribe links work as long as the schedule exists. */
export const CONFIRM_LINK_DAYS = 7;

/** `<scheduleId>.<email base64url>.<expiry seconds or 0>.<HMAC>`. */
export function linkToken(
  action: LinkAction,
  scheduleId: string,
  email: string,
  now = Date.now(),
): string {
  const expires = action === 'confirm' ? Math.floor(now / 1000) + CONFIRM_LINK_DAYS * 86_400 : 0;
  const payload = `${scheduleId}.${Buffer.from(email).toString('base64url')}.${String(expires)}`;
  return `${payload}.${blindIndex(`report-schedule-${action}`, payload)}`;
}

export function readLinkToken(
  action: LinkAction,
  token: string,
  now = Date.now(),
): { scheduleId: string; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [scheduleId = '', email64 = '', expires = '', signature = ''] = parts;
  if (!/^[a-f0-9]{24}$/.test(scheduleId) || !/^\d{1,12}$/.test(expires)) return null;
  const payload = `${scheduleId}.${email64}.${expires}`;
  if (!safeEqual(signature, blindIndex(`report-schedule-${action}`, payload))) return null;
  const expiry = Number(expires);
  if (action === 'confirm' && (expiry === 0 || expiry * 1000 < now)) return null;
  return { scheduleId, email: Buffer.from(email64, 'base64url').toString('utf8') };
}

const linkUrl = (action: LinkAction, token: string) =>
  `${env.WEB_APP_URL}/report-email?action=${action}&token=${encodeURIComponent(token)}`;

// ---------- CRUD ----------

function toDto(row: ReportSchedule): ReportScheduleDto {
  return {
    id: row._id.toString(),
    name: row.name,
    query: reportQuerySchema.parse(row.query),
    frequency: row.frequency,
    weekday: row.weekday,
    format: row.format,
    recipients: row.recipients.map((recipient) => ({
      email: recipient.email,
      confirmed: Boolean(recipient.confirmedAt),
    })),
    status: row.status,
    pausedReason: row.pausedReason ?? null,
    lastSentAt: row.lastSentAt?.toISOString() ?? null,
    failures: row.failures,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The saved query without page and dates (they are set when the report is sent). */
const storedQuery = (query: ScheduleInput['query']) => {
  const { page: _page, compare: _compare, ...rest } = query;
  return rest;
};

async function owner(userId: string) {
  const user = await UserModel.findById(userId).select('email name role status').lean();
  if (!user) throw notFound('Account not found');
  return user;
}

async function sendConfirmations(
  schedule: { _id: Types.ObjectId; name: string },
  ownerName: string,
  emails: string[],
): Promise<void> {
  for (const email of emails)
    await sendEmail({
      template: 'notification',
      to: email,
      props: {
        name: 'there',
        title: `${ownerName} wants to send you Adspherio reports`,
        paragraphs: [
          `${ownerName} added this email address to the scheduled report "${schedule.name}" on Adspherio.`,
          'Confirm to start getting it. If you do not know about this, ignore this email and you will get nothing.',
        ],
        notice: {
          tone: 'info',
          text: `The link works for ${String(CONFIRM_LINK_DAYS)} days.`,
        },
        cta: {
          label: 'Confirm',
          url: linkUrl('confirm', linkToken('confirm', schedule._id.toString(), email)),
        },
      },
      related: { type: 'report_schedule', id: schedule._id },
    }).catch((error: unknown) => {
      logger.warn({ err: error, scheduleId: schedule._id }, 'report confirmation email not queued');
    });
}

export async function listSchedules(userId: string): Promise<ReportScheduleDto[]> {
  const rows = await ReportScheduleModel.find({ userId: oid(userId) })
    .sort({ createdAt: -1 })
    .lean<ReportSchedule[]>();
  return rows.map(toDto);
}

export async function createSchedule(
  userId: string,
  input: ScheduleInput,
  ctx: RequestContext,
): Promise<ReportScheduleDto> {
  const user = await owner(userId);
  if ((await ReportScheduleModel.countDocuments({ userId: user._id })) >= MAX_REPORT_SCHEDULES)
    throw badRequest(
      `You can have up to ${String(MAX_REPORT_SCHEDULES)} scheduled reports. Delete one to add another`,
      [{ path: 'name', message: 'Too many scheduled reports' }],
    );
  const now = new Date();
  const schedule = await ReportScheduleModel.create({
    userId: user._id,
    name: input.name,
    query: storedQuery(input.query),
    frequency: input.frequency,
    weekday: input.weekday,
    format: input.format,
    recipients: input.recipients.map((email) => ({
      email,
      ...(email === user.email ? { confirmedAt: now } : {}),
    })),
  });
  await sendConfirmations(
    schedule,
    user.name,
    input.recipients.filter((email) => email !== user.email),
  );
  await audit(ctx, {
    action: 'report_schedule.create',
    targetType: 'report_schedule',
    targetId: schedule._id,
    after: { name: input.name, frequency: input.frequency, recipients: input.recipients.length },
  });
  return toDto(schedule.toObject<ReportSchedule>());
}

export async function updateSchedule(
  userId: string,
  id: string,
  input: ScheduleInput,
  ctx: RequestContext,
): Promise<ReportScheduleDto> {
  const user = await owner(userId);
  const current = await ReportScheduleModel.findOne({ _id: oid(id), userId: user._id }).lean();
  if (!current) throw notFound('Scheduled report not found');
  const confirmed = new Map(current.recipients.map((r) => [r.email, r.confirmedAt]));
  const now = new Date();
  const recipients = input.recipients.map((email) => {
    const at = email === user.email ? (confirmed.get(email) ?? now) : confirmed.get(email);
    return { email, ...(at ? { confirmedAt: at } : {}) };
  });
  const added = input.recipients.filter((email) => email !== user.email && !confirmed.has(email));
  const updated = await ReportScheduleModel.findOneAndUpdate(
    { _id: current._id, userId: user._id },
    {
      $set: {
        name: input.name,
        query: storedQuery(input.query),
        frequency: input.frequency,
        weekday: input.weekday,
        format: input.format,
        recipients,
      },
    },
    { returnDocument: 'after' },
  ).lean<ReportSchedule>();
  if (!updated) throw notFound('Scheduled report not found');
  await sendConfirmations(updated, user.name, added);
  await audit(ctx, {
    action: 'report_schedule.update',
    targetType: 'report_schedule',
    targetId: updated._id,
    before: { recipients: current.recipients.length, frequency: current.frequency },
    after: { recipients: recipients.length, frequency: input.frequency },
  });
  return toDto(updated);
}

export async function setScheduleStatus(
  userId: string,
  id: string,
  status: 'active' | 'paused',
): Promise<ReportScheduleDto> {
  const updated = await ReportScheduleModel.findOneAndUpdate(
    { _id: oid(id), userId: oid(userId) },
    status === 'paused'
      ? { $set: { status, pausedReason: 'user' } }
      : { $set: { status, failures: 0 }, $unset: { pausedReason: 1, lastError: 1 } },
    { returnDocument: 'after' },
  ).lean<ReportSchedule>();
  if (!updated) throw notFound('Scheduled report not found');
  return toDto(updated);
}

export async function removeSchedule(
  userId: string,
  id: string,
  ctx: RequestContext,
): Promise<void> {
  const result = await ReportScheduleModel.deleteOne({ _id: oid(id), userId: oid(userId) });
  if (result.deletedCount === 0) throw notFound('Scheduled report not found');
  await audit(ctx, {
    action: 'report_schedule.delete',
    targetType: 'report_schedule',
    targetId: oid(id),
  });
}

// ---------- Links from emails ----------

/** A recipient confirms; true when the link was good. */
export async function confirmRecipient(token: string): Promise<boolean> {
  const link = readLinkToken('confirm', token);
  if (!link) return false;
  const result = await ReportScheduleModel.updateOne(
    { _id: oid(link.scheduleId), 'recipients.email': link.email },
    { $set: { 'recipients.$.confirmedAt': new Date() } },
  );
  return result.matchedCount > 0;
}

/** A recipient leaves; the schedule pauses when nobody is left. True when the link was good. */
export async function unsubscribeRecipient(token: string): Promise<boolean> {
  const link = readLinkToken('unsubscribe', token);
  if (!link) return false;
  const updated = await ReportScheduleModel.findOneAndUpdate(
    { _id: oid(link.scheduleId) },
    { $pull: { recipients: { email: link.email } } },
    { returnDocument: 'after' },
  ).lean<ReportSchedule>();
  if (!updated) return true; // The schedule is gone: nothing more will be sent.
  if (updated.recipients.length === 0)
    await ReportScheduleModel.updateOne(
      { _id: updated._id },
      { $set: { status: 'paused', pausedReason: 'user' } },
    );
  return true;
}

// ---------- Sending ----------

const dayMs = (key: string) => Date.parse(`${key}T00:00:00Z`);
const keyOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dateLabel = (key: string, withYear = true) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(new Date(dayMs(key)));

/** Yesterday, or the 7 days ending yesterday (IST). */
export function scheduleRange(
  frequency: 'daily' | 'weekly',
  now: Date,
): { from: string; to: string; label: string } {
  const to = keyOf(dayMs(istDayKey(now)) - DAY_MS);
  if (frequency === 'daily') return { from: to, to, label: dateLabel(to) };
  const from = keyOf(dayMs(to) - 6 * DAY_MS);
  return { from, to, label: `${dateLabel(from, false)} – ${dateLabel(to)}` };
}

const isoWeekday = (now: Date) => {
  const day = istDayOfWeek(now);
  return day === 0 ? 7 : day;
};

/**
 * The 08:00 IST job: queues each due schedule once a day. Daily schedules are due every day,
 * weekly ones on their weekday. Accounts that are not active (for example suspended) are skipped.
 */
export async function queueDueSchedules(
  now: Date,
  enqueue: (scheduleId: string, day: string) => Promise<unknown>,
): Promise<number> {
  const today = istDayKey(now);
  const due = await ReportScheduleModel.find({
    status: 'active',
    lastRunDay: trusted({ $ne: today }),
    $or: [{ frequency: 'daily' }, { frequency: 'weekly', weekday: isoWeekday(now) }],
  })
    .select('_id userId')
    .lean();
  const owners = await UserModel.find({ _id: trusted({ $in: due.map((row) => row.userId) }) })
    .select('status')
    .lean();
  const active = new Set(
    owners
      .filter((user) => user.status === AccountStatus.Active)
      .map((user) => user._id.toString()),
  );
  let queued = 0;
  for (const row of due) {
    if (!active.has(row.userId.toString())) continue;
    await enqueue(row._id.toString(), today);
    queued += 1;
  }
  return queued;
}

const FORMAT_LABEL = { csv: 'CSV', xlsx: 'Excel', pdf: 'PDF' } as const;

export type SendResult = 'sent' | 'skipped' | 'no_recipients' | 'failed';

/** Sends one schedule's report for today's run. Never throws: failures are counted. */
export async function sendSchedule(scheduleId: string, now = new Date()): Promise<SendResult> {
  const schedule = await ReportScheduleModel.findById(scheduleId).lean<ReportSchedule>();
  const today = istDayKey(now);
  if (!schedule || schedule.status !== 'active' || schedule.lastRunDay === today) return 'skipped';
  const user = await UserModel.findById(schedule.userId).select('email name role status').lean();
  if (user?.status !== AccountStatus.Active) return 'skipped';
  const recipients = schedule.recipients.filter((recipient) => recipient.confirmedAt);
  if (recipients.length === 0) {
    await ReportScheduleModel.updateOne({ _id: schedule._id }, { $set: { lastRunDay: today } });
    return 'no_recipients';
  }

  try {
    const range = scheduleRange(schedule.frequency, now);
    const query = reportQuerySchema.parse({ ...schedule.query, from: range.from, to: range.to });
    const scope: ReportScope = {
      role: user.role,
      userId: user._id.toString(),
    };
    const report = await runReport({ ...query, page: 1, limit: 1 }, scope);
    const file =
      schedule.format === 'pdf'
        ? await buildPdf(query, scope)
        : await buildFile((await collectRows(query, scope)).rows, scope.role, schedule.format);
    const exportId = `${randomUUID()}.${schedule.format}`;
    await putPrivateFile(scope.userId, exportId, file.body, file.contentType);
    const filename = `adspherio-${schedule.frequency}-report-${range.to}.${schedule.format}`;
    const attach = file.body.length <= SCHEDULE_ATTACH_MAX_BYTES;
    const downloadUrl = attach
      ? undefined
      : await signedDownloadUrl(
          'private',
          exportKey(scope.userId, exportId),
          SCHEDULE_LINK_DAYS * 86_400,
          filename,
        );
    for (const recipient of recipients)
      await sendEmail({
        template: 'scheduled_report',
        to: recipient.email,
        props: {
          scheduleName: schedule.name,
          accountName: await accountName(scope),
          range: range.label,
          totals: pdfSummary(report.totals, scope.role),
          ...(downloadUrl ? { downloadUrl } : {}),
          linkDays: SCHEDULE_LINK_DAYS,
          format: FORMAT_LABEL[schedule.format],
          reportsUrl: `${env.WEB_APP_URL}/reports`,
          unsubscribeUrl: linkUrl(
            'unsubscribe',
            linkToken('unsubscribe', schedule._id.toString(), recipient.email),
          ),
        },
        related: { type: 'report_schedule', id: schedule._id },
        ...(attach
          ? {
              attachments: [
                {
                  filename,
                  bucket: 'private' as const,
                  key: exportKey(scope.userId, exportId),
                  contentType: file.contentType,
                },
              ],
            }
          : {}),
      });
    await ReportScheduleModel.updateOne(
      { _id: schedule._id },
      { $set: { lastRunDay: today, lastSentAt: now, failures: 0 }, $unset: { lastError: 1 } },
    );
    return 'sent';
  } catch (error) {
    const failures = schedule.failures + 1;
    const pause = failures >= SCHEDULE_MAX_FAILURES;
    logger.error({ err: error, scheduleId, failures }, 'scheduled report failed');
    await ReportScheduleModel.updateOne(
      { _id: schedule._id },
      {
        $set: {
          lastRunDay: today,
          failures,
          lastError: (error instanceof Error ? error.message : String(error)).slice(0, 300),
          ...(pause ? { status: 'paused', pausedReason: 'failures' } : {}),
        },
      },
    );
    if (pause) await notify(schedule.userId, 'reports.schedule_paused', { name: schedule.name });
    return 'failed';
  }
}
