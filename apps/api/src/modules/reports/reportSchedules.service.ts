/**
 * Scheduled email reports (RPX-04, plan 12 C15). At 08:00 IST the due schedules are queued one
 * by one; each send runs the saved query for yesterday (daily) or the 7 days ending yesterday
 * (weekly), and emails the totals with the file attached (or linked when too big). Addresses
 * other than the account's own email get reports only after they confirm by a link. Every email
 * has a signed unsubscribe link. Three failed sends in a row pause the schedule.
 *
 * Abuse limits (security review H1, M5): a confirmation email goes to an address at most once per
 * schedule while its link works (7 days, also when the address is removed and added again), at
 * most 3 times a day per address from all senders and 20 times a day per sending user. Admins can
 * only send to admin accounts. The email names the account's business, never free text.
 */
import { randomUUID } from 'node:crypto';

import {
  AccountStatus,
  MAX_REPORT_SCHEDULES,
  Role,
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
import { LIMITS, refund, tryConsume } from '@/lib/rateLimit';
import { getRedis } from '@/lib/redis';
import type { RequestContext } from '@/lib/requestContext';
import { safeEqual } from '@/lib/safeEqual';
import { signedDownloadUrl } from '@/lib/storage';
import { audit } from '@/modules/audit/audit.service';
import { sendEmail } from '@/modules/email/email.service';
import { notify } from '@/modules/notifications/notification.service';
import { UserModel } from '@/modules/users/user.model';

import { accountName, buildFile, buildPdf, collectRows } from './export.service';
import { putScheduledReportFile, scheduledReportKey } from './export.storage';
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
const CONFIRM_LINK_MS = CONFIRM_LINK_DAYS * DAY_MS;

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
  // Mail apps sometimes keep a full stop that follows a link in plain text.
  const parts = token.replace(/\.+$/, '').split('.');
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

/** True while a confirmation link sent at `sentAt` still works. */
const linkStillWorks = (sentAt: Date | null | undefined, now = Date.now()) =>
  Boolean(sentAt && now - sentAt.getTime() < CONFIRM_LINK_MS);

/** `r***@example.com`: recipient addresses in audit logs. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email.charAt(0)}***${email.slice(at)}`;
}

/** One line of plain text (no control characters or line breaks), at most `max` characters. */
const plainText = (text: string, max = 60) =>
  text
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, max)
    .trim();

function toDto(row: ReportSchedule): ReportScheduleDto {
  const now = Date.now();
  return {
    id: row._id.toString(),
    name: row.name,
    query: reportQuerySchema.parse(row.query),
    frequency: row.frequency,
    weekday: row.weekday,
    format: row.format,
    recipients: row.recipients.map((recipient) =>
      recipient.confirmedAt
        ? { email: recipient.email, confirmed: true }
        : {
            email: recipient.email,
            confirmed: false,
            confirmEmailSent: linkStillWorks(recipient.confirmSentAt, now),
          },
    ),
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

/**
 * Admin reports hold every account's numbers, so they only go to admin accounts (review M5).
 * Throws 400 with a field error for each other address.
 */
async function checkAdminRecipients(
  user: { email: string; role: string },
  emails: string[],
): Promise<void> {
  if (user.role !== Role.Admin) return;
  const others = emails.filter((email) => email !== user.email);
  if (others.length === 0) return;
  const admins = await UserModel.find({ email: trusted({ $in: others }), role: Role.Admin })
    .select('email')
    .lean();
  const adminEmails = new Set(admins.map((admin) => admin.email));
  const errors = emails.flatMap((email, index) =>
    email === user.email || adminEmails.has(email)
      ? []
      : [{ path: `recipients.${String(index)}`, message: 'Not an admin account' }],
  );
  if (errors.length > 0)
    throw badRequest('Admin reports can only be sent to admin accounts', errors);
}

/**
 * Remembers for 7 days that a confirmation email went to this schedule and address, so removing
 * and adding the address again sends no new email while the first link works. Kept in Redis (not
 * on the schedule) because the address is no longer a recipient in between; if Redis is down this
 * memory is skipped and the per-address and per-user limits still apply.
 */
const confirmMemoKey = (scheduleId: string, email: string) =>
  `rs:confirm:${scheduleId}:${blindIndex('report-confirm-sent', email)}`;

async function rememberConfirmSent(scheduleId: string, email: string, at: Date): Promise<void> {
  try {
    await getRedis().set(
      confirmMemoKey(scheduleId, email),
      String(at.getTime()),
      'PX',
      CONFIRM_LINK_MS,
    );
  } catch (error) {
    logger.warn({ err: error }, 'report confirmation not remembered');
  }
}

async function earlierConfirmSent(scheduleId: string, email: string): Promise<Date | undefined> {
  try {
    const value = await getRedis().get(confirmMemoKey(scheduleId, email));
    return value && /^\d{1,15}$/.test(value) ? new Date(Number(value)) : undefined;
  } catch (error) {
    logger.warn({ err: error }, 'report confirmation memory not read');
    return undefined;
  }
}

/** Per-user and per-address limits on confirmation emails; false = do not send now. */
async function mayEmail(userId: string, email: string): Promise<boolean> {
  if (!(await tryConsume(LIMITS.reportConfirmPerUser, userId))) return false;
  if (await tryConsume(LIMITS.reportConfirmPerAddress, blindIndex('report-confirm-to', email)))
    return true;
  await refund(LIMITS.reportConfirmPerUser, userId);
  return false;
}

/**
 * Sends the confirmation emails that the limits allow and records `confirmSentAt` for them. The
 * email names the account's business name (cut to 60 characters), never the schedule's name.
 */
async function sendConfirmations(
  user: { _id: Types.ObjectId; role: ReportScope['role'] },
  schedule: { _id: Types.ObjectId; frequency: 'daily' | 'weekly' },
  emails: string[],
): Promise<void> {
  if (emails.length === 0) return;
  const business = plainText(await accountName({ role: user.role, userId: user._id.toString() }));
  const scheduleId = schedule._id.toString();
  for (const email of emails) {
    if (!(await mayEmail(user._id.toString(), email))) {
      logger.info({ scheduleId }, 'report confirmation email held back by the rate limit');
      continue;
    }
    const sentAt = new Date();
    try {
      await sendEmail({
        template: 'notification',
        to: email,
        props: {
          name: 'there',
          title: `${business} wants to send you Adspherio reports`,
          paragraphs: [
            `${business} added this email address to a ${schedule.frequency} report on Adspherio.`,
            'Confirm to start getting it. If you do not know about this, ignore this email and you will get nothing.',
          ],
          notice: {
            tone: 'info',
            text: `The link works for ${String(CONFIRM_LINK_DAYS)} days.`,
          },
          cta: {
            label: 'Confirm',
            url: linkUrl('confirm', linkToken('confirm', scheduleId, email, sentAt.getTime())),
          },
        },
        related: { type: 'report_schedule', id: schedule._id },
      });
    } catch (error) {
      logger.warn({ err: error, scheduleId }, 'report confirmation email not queued');
      continue;
    }
    await ReportScheduleModel.updateOne(
      { _id: schedule._id, 'recipients.email': email },
      { $set: { 'recipients.$.confirmSentAt': sentAt } },
    );
    await rememberConfirmSent(scheduleId, email, sentAt);
  }
}

async function reload(id: Types.ObjectId): Promise<ReportSchedule> {
  const row = await ReportScheduleModel.findById(id).lean<ReportSchedule>();
  if (!row) throw notFound('Scheduled report not found');
  return row;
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
  await checkAdminRecipients(user, input.recipients);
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
    user,
    schedule,
    input.recipients.filter((email) => email !== user.email),
  );
  await audit(ctx, {
    action: 'report_schedule.create',
    targetType: 'report_schedule',
    targetId: schedule._id,
    after: {
      name: input.name,
      frequency: input.frequency,
      recipients: input.recipients.map(maskEmail),
    },
  });
  return toDto(await reload(schedule._id));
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
  await checkAdminRecipients(user, input.recipients);
  const before = new Map(current.recipients.map((recipient) => [recipient.email, recipient]));
  const now = new Date();
  const recipients: { email: string; confirmedAt?: Date; confirmSentAt?: Date }[] = [];
  /** Unconfirmed addresses without a working confirmation link. */
  const toConfirm: string[] = [];
  for (const email of input.recipients) {
    const old = before.get(email);
    if (email === user.email) {
      recipients.push({ email, confirmedAt: old?.confirmedAt ?? now });
      continue;
    }
    if (old?.confirmedAt) {
      recipients.push({ email, confirmedAt: old.confirmedAt });
      continue;
    }
    // Removed and added again: the email sent before still counts while its link works.
    const sentAt = old?.confirmSentAt ?? (await earlierConfirmSent(id, email));
    recipients.push({ email, ...(sentAt ? { confirmSentAt: sentAt } : {}) });
    if (!linkStillWorks(sentAt, now.getTime())) toConfirm.push(email);
  }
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
  await sendConfirmations(user, updated, toConfirm);
  await audit(ctx, {
    action: 'report_schedule.update',
    targetType: 'report_schedule',
    targetId: updated._id,
    before: {
      name: current.name,
      frequency: current.frequency,
      recipients: current.recipients.map((recipient) => maskEmail(recipient.email)),
    },
    after: {
      name: input.name,
      frequency: input.frequency,
      recipients: input.recipients.map(maskEmail),
    },
  });
  return toDto(await reload(updated._id));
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

/**
 * A recipient confirms; true when the link was good. The first confirmation of an address other
 * than the owner's tells the owner (in-app notification).
 */
export async function confirmRecipient(token: string): Promise<boolean> {
  const link = readLinkToken('confirm', token);
  if (!link) return false;
  const schedule = await ReportScheduleModel.findOneAndUpdate(
    {
      _id: oid(link.scheduleId),
      recipients: trusted({
        $elemMatch: { email: link.email, confirmedAt: { $exists: false } },
      }),
    },
    { $set: { 'recipients.$.confirmedAt': new Date() } },
  )
    .select('userId name')
    .lean();
  if (schedule) {
    const user = await UserModel.findById(schedule.userId).select('email').lean();
    if (user && user.email !== link.email)
      await notify(schedule.userId, 'reports.recipient_confirmed', {
        name: schedule.name,
        email: link.email,
      });
    return true;
  }
  // Confirmed before: the link still says yes.
  return (
    (await ReportScheduleModel.exists({
      _id: oid(link.scheduleId),
      'recipients.email': link.email,
    })) !== null
  );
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
    const fileId = `${randomUUID()}.${schedule.format}`;
    await putScheduledReportFile(scope.userId, fileId, file.body, file.contentType);
    const filename = `adspherio-${schedule.frequency}-report-${range.to}.${schedule.format}`;
    const attach = file.body.length <= SCHEDULE_ATTACH_MAX_BYTES;
    const downloadUrl = attach
      ? undefined
      : await signedDownloadUrl(
          'private',
          scheduledReportKey(scope.userId, fileId),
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
                  key: scheduledReportKey(scope.userId, fileId),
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
