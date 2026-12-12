/** Plan 12 batch 2: scheduled email reports (RPX-04, C15). */
import { AccountStatus, Role } from '@adspherio/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '@/config/env';
import { closeRedis } from '@/lib/redis';
import type * as Storage from '@/lib/storage';
import { putObject } from '@/lib/storage';
import { AdvertiserProfileModel } from '@/modules/accounts/advertiserProfile.model';
import { startSession } from '@/modules/auth/auth.service';
import { AuditLogModel } from '@/modules/audit/auditLog.model';
import { EmailLogModel } from '@/modules/email/emailLog.model';
import { NotificationModel } from '@/modules/notifications/notification.model';
import { ReportScheduleModel } from '@/modules/reports/reportSchedule.model';
import {
  linkToken,
  maskEmail,
  queueDueSchedules,
  readLinkToken,
  scheduleRange,
  sendSchedule,
} from '@/modules/reports/reportSchedules.service';

import { isReachable } from './helpers/services';
import {
  createUser,
  lastEmail,
  resetTestDb,
  sentEmails,
  startTestDb,
  stopTestDb,
  testApp,
} from './helpers/testApp';

vi.mock('@/jobs/queues', async (importOriginal) =>
  (await import('./helpers/emailQueueMock')).mockEmailQueue(await importOriginal()),
);
// Files go nowhere: the tests check what would be stored and attached.
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof Storage>()),
  putObject: vi.fn(() => Promise.resolve()),
  signedDownloadUrl: vi.fn(() => Promise.resolve('https://files.example/report.pdf')),
}));

const app = testApp();
const ctx = { actorRole: 'system' as const, ip: '127.0.0.1', ipHash: 'x', userAgent: 'test' };
const bearer = async (user: Awaited<ReturnType<typeof createUser>>) => ({
  Authorization: `Bearer ${(await startSession(user, ctx)).accessToken}`,
});
/** Monday 14 Dec 2026, 08:00 IST. */
const MONDAY_8AM = new Date('2026-12-14T02:30:00Z');
const query = { from: '2026-12-01', to: '2026-12-01', groupBy: 'campaign' };

const redisUp = await isReachable(env.REDIS_URL, 6379);

beforeAll(startTestDb, 120_000);
afterAll(async () => {
  await stopTestDb();
  if (redisUp) await closeRedis();
});
beforeEach(async () => {
  await resetTestDb();
  sentEmails.length = 0;
  vi.mocked(putObject).mockClear();
});

const tokenFrom = (url: unknown) => new URL(String(url)).searchParams.get('token') ?? '';

describe('scheduled reports API (RPX-04)', () => {
  it('creates a schedule; other addresses confirm by a signed link first', async () => {
    const owner = await createUser({ email: 'owner@example.com', role: Role.Advertiser });
    const headers = await bearer(owner);
    const made = await request(app)
      .post('/api/v1/reports/schedules')
      .set(headers)
      .send({
        name: 'Daily summary',
        query,
        frequency: 'daily',
        format: 'pdf',
        recipients: ['owner@example.com', 'Boss@Example.com'],
      });
    expect(made.status).toBe(201);
    expect(made.body.data.recipients).toEqual([
      { email: 'owner@example.com', confirmed: true },
      { email: 'boss@example.com', confirmed: false, confirmEmailSent: true },
    ]);
    expect(made.body.data.query).not.toHaveProperty('compare');

    const invite = await lastEmail('boss@example.com', 'notification');
    expect(invite?.subject).toContain('wants to send you Adspherio reports');
    // The schedule's free-text name is not in the confirmation email.
    expect(JSON.stringify(invite)).not.toContain('Daily summary');
    const token = tokenFrom((invite?.props.cta as { url: string }).url);
    // A link for another action or a changed token does nothing.
    expect(readLinkToken('unsubscribe', token)).toBeNull();
    expect(
      (
        await request(app)
          .post('/api/v1/public/report-links/confirm')
          .send({ token: `${token}x` })
      ).status,
    ).toBe(400);
    const confirmed = await request(app)
      .post('/api/v1/public/report-links/confirm')
      .send({ token });
    expect(confirmed.status).toBe(200);
    const list = await request(app).get('/api/v1/reports/schedules').set(headers);
    expect(list.body.data[0].recipients[1]).toEqual({ email: 'boss@example.com', confirmed: true });
    // The owner hears about it once, in the app.
    expect(
      (await request(app).post('/api/v1/public/report-links/confirm').send({ token })).status,
    ).toBe(200);
    const told = await NotificationModel.find({
      userId: owner._id,
      type: 'reports.recipient_confirmed',
    }).lean();
    expect(told).toHaveLength(1);

    // Others cannot see or change it.
    const other = await createUser({ role: Role.Advertiser });
    const id = made.body.data.id as string;
    expect(
      (
        await request(app)
          .get('/api/v1/reports/schedules')
          .set(await bearer(other))
      ).body.data,
    ).toEqual([]);
    expect(
      (
        await request(app)
          .post(`/api/v1/reports/schedules/${id}/pause`)
          .set(await bearer(other))
      ).status,
    ).toBe(404);

    const paused = await request(app).post(`/api/v1/reports/schedules/${id}/pause`).set(headers);
    expect(paused.body.data).toMatchObject({ status: 'paused', pausedReason: 'user' });
    expect((await request(app).delete(`/api/v1/reports/schedules/${id}`).set(headers)).status).toBe(
      204,
    );
  });

  it('checks the recipients', async () => {
    const owner = await createUser({ role: Role.Publisher });
    const res = await request(app)
      .post('/api/v1/reports/schedules')
      .set(await bearer(owner))
      .send({
        name: 'Too many',
        query,
        frequency: 'weekly',
        recipients: ['a@example.com', 'A@example.com'],
      });
    expect(res.status).toBe(400);
  });
});

describe('scheduled report abuse limits (security review H1, M5)', () => {
  const body = (recipients: string[], name = 'Report') => ({
    name,
    query,
    frequency: 'daily',
    format: 'pdf',
    recipients,
  });
  const invites = (email: string) =>
    EmailLogModel.countDocuments({ to: email, template: 'notification' });

  it('the email names the business (cut to 60 characters), not free text', async () => {
    const owner = await createUser({ role: Role.Advertiser });
    await AdvertiserProfileModel.create({
      userId: owner._id,
      businessName: `Shop ${'x'.repeat(80)}`,
      contactPerson: 'Asha',
      phone: '+919876543210',
      address: { line1: '1 FC Road', city: 'Pune', stateCode: 'MH', pincode: '411004' },
    });
    const res = await request(app)
      .post('/api/v1/reports/schedules')
      .set(await bearer(owner))
      .send(body(['friend@example.com'], 'Visit https://spam.example now'));
    expect(res.status).toBe(201);
    const invite = await lastEmail('friend@example.com', 'notification');
    expect(invite?.subject).toContain(`Shop ${'x'.repeat(55)} wants to send you Adspherio reports`);
    expect(invite?.subject).not.toContain('x'.repeat(56));
    expect(JSON.stringify(invite)).not.toContain('spam.example');
  });

  it.skipIf(!redisUp)(
    'sends one confirmation per address while its link works, also after remove and re-add',
    async () => {
      const owner = await createUser({ role: Role.Advertiser });
      const headers = await bearer(owner);
      const made = await request(app)
        .post('/api/v1/reports/schedules')
        .set(headers)
        .send(body([owner.email, 'boss@example.com']));
      const id = made.body.data.id as string;
      expect(await invites('boss@example.com')).toBe(1);
      const firstSentAt = (await ReportScheduleModel.findById(id).lean())?.recipients[1]
        ?.confirmSentAt;
      expect(firstSentAt).toBeInstanceOf(Date);

      // Saved again with the same address: no new email.
      await request(app)
        .put(`/api/v1/reports/schedules/${id}`)
        .set(headers)
        .send(body([owner.email, 'boss@example.com'], 'Renamed'));
      // Removed, then added back: still no new email, and the first send time is kept.
      await request(app)
        .put(`/api/v1/reports/schedules/${id}`)
        .set(headers)
        .send(body([owner.email]));
      const back = await request(app)
        .put(`/api/v1/reports/schedules/${id}`)
        .set(headers)
        .send(body([owner.email, 'boss@example.com']));
      expect(back.status).toBe(200);
      expect(back.body.data.recipients[1]).toEqual({
        email: 'boss@example.com',
        confirmed: false,
        confirmEmailSent: true,
      });
      expect(await invites('boss@example.com')).toBe(1);
      expect((await ReportScheduleModel.findById(id).lean())?.recipients[1]?.confirmSentAt).toEqual(
        firstSentAt,
      );

      // Once the link has expired, saving again sends a new one.
      await ReportScheduleModel.updateOne(
        { _id: id },
        { $set: { 'recipients.1.confirmSentAt': new Date(Date.now() - 8 * 86_400_000) } },
      );
      await request(app)
        .put(`/api/v1/reports/schedules/${id}`)
        .set(headers)
        .send(body([owner.email, 'boss@example.com']));
      expect(await invites('boss@example.com')).toBe(2);
    },
  );

  it('limits confirmation emails per address (3 a day from all senders)', async () => {
    for (let i = 0; i < 4; i += 1) {
      const owner = await createUser({ role: Role.Advertiser });
      const res = await request(app)
        .post('/api/v1/reports/schedules')
        .set(await bearer(owner))
        .send(body(['target@example.com']));
      expect(res.status).toBe(201);
      expect(res.body.data.recipients[0]).toEqual({
        email: 'target@example.com',
        confirmed: false,
        confirmEmailSent: i < 3,
      });
    }
    expect(await invites('target@example.com')).toBe(3);
  });

  it('limits confirmation emails per sending user (20 a day)', async () => {
    const owner = await createUser({ role: Role.Advertiser });
    const headers = await bearer(owner);
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post('/api/v1/reports/schedules')
        .set(headers)
        .send(body([0, 1, 2, 3].map((n) => `r${String(i)}-${String(n)}@example.com`)));
      expect(
        (res.body.data.recipients as { confirmEmailSent: boolean }[]).every(
          (recipient) => recipient.confirmEmailSent,
        ),
      ).toBe(true);
    }
    const over = await request(app)
      .post('/api/v1/reports/schedules')
      .set(headers)
      .send(body(['one-more@example.com']));
    expect(over.status).toBe(201);
    expect(over.body.data.recipients[0]).toMatchObject({ confirmEmailSent: false });
    expect(sentEmails).toHaveLength(20);
  });

  it('limits saving schedules to 30 an hour per user', async () => {
    const owner = await createUser({ role: Role.Publisher });
    const headers = await bearer(owner);
    for (let i = 0; i < 30; i += 1)
      expect(
        (await request(app).post('/api/v1/reports/schedules').set(headers).send({ name: '' }))
          .status,
      ).toBe(400);
    expect(
      (
        await request(app)
          .put('/api/v1/reports/schedules/0123456789abcdef01234567')
          .set(headers)
          .send({ name: '' })
      ).status,
    ).toBe(429);
  });

  it('admins send only to admin accounts; the audit masks the addresses', async () => {
    const admin = await createUser({
      role: Role.Admin,
      email: 'admin@example.com',
      twoFactorSecret: 'JBSWY3DPEHPK3PXP',
    });
    await createUser({ role: Role.Admin, email: 'second.admin@example.com' });
    await createUser({ role: Role.Advertiser, email: 'customer@example.com' });
    const headers = await bearer(admin);
    const refused = await request(app)
      .post('/api/v1/reports/schedules')
      .set(headers)
      .send(body(['admin@example.com', 'customer@example.com', 'outsider@example.com']));
    expect(refused.status).toBe(400);
    expect(refused.body.error.details).toEqual([
      { path: 'recipients.1', message: 'Not an admin account' },
      { path: 'recipients.2', message: 'Not an admin account' },
    ]);
    expect(sentEmails).toHaveLength(0);

    const made = await request(app)
      .post('/api/v1/reports/schedules')
      .set(headers)
      .send(body(['admin@example.com', 'second.admin@example.com']));
    expect(made.status).toBe(201);
    const id = made.body.data.id as string;
    const changed = await request(app)
      .put(`/api/v1/reports/schedules/${id}`)
      .set(headers)
      .send(body(['admin@example.com', 'customer@example.com']));
    expect(changed.status).toBe(400);

    const logs = await AuditLogModel.find({ targetId: id }).lean();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.changes?.after).toMatchObject({
      recipients: ['a***@example.com', 's***@example.com'],
    });
    expect(JSON.stringify(logs)).not.toContain('admin@example.com');
    expect(maskEmail('robert@example.com')).toBe('r***@example.com');
  });
});

describe('sending scheduled reports (RPX-04)', () => {
  async function schedule(
    over: Partial<{
      frequency: 'daily' | 'weekly';
      weekday: number;
      status: 'active' | 'paused';
    }> = {},
    ownerStatus: string = AccountStatus.Active,
  ) {
    const owner = await createUser({ role: Role.Advertiser, status: ownerStatus as never });
    return ReportScheduleModel.create({
      userId: owner._id,
      name: 'My report',
      query,
      frequency: 'daily',
      weekday: 1,
      format: 'pdf',
      recipients: [
        { email: owner.email, confirmedAt: new Date() },
        { email: 'unconfirmed@example.com' },
      ],
      ...over,
    });
  }

  it('queues the due schedules once a day at 08:00 IST (fake clock)', async () => {
    const daily = await schedule();
    const monday = await schedule({ frequency: 'weekly', weekday: 1 });
    await schedule({ frequency: 'weekly', weekday: 3 });
    await schedule({ status: 'paused' });
    await schedule({}, AccountStatus.Suspended);
    const queued: string[] = [];
    await queueDueSchedules(MONDAY_8AM, (id, day) => {
      queued.push(`${id}@${day}`);
      return Promise.resolve();
    });
    expect(queued.sort()).toEqual(
      [`${daily._id.toString()}@2026-12-14`, `${monday._id.toString()}@2026-12-14`].sort(),
    );
    expect(scheduleRange('daily', MONDAY_8AM)).toMatchObject({
      from: '2026-12-13',
      to: '2026-12-13',
    });
    expect(scheduleRange('weekly', MONDAY_8AM)).toMatchObject({
      from: '2026-12-07',
      to: '2026-12-13',
    });
  });

  it('emails confirmed recipients the totals with the file attached, once a day', async () => {
    const row = await schedule();
    expect(await sendSchedule(row._id.toString(), MONDAY_8AM)).toBe('sent');
    expect(await sendSchedule(row._id.toString(), MONDAY_8AM)).toBe('skipped');

    expect(sentEmails).toHaveLength(1); // the unconfirmed address gets nothing
    const email = sentEmails[0];
    expect(email?.props).toMatchObject({
      scheduleName: 'My report',
      range: '13 Dec 2026',
      format: 'PDF',
      totals: expect.arrayContaining([{ label: 'Impressions', value: '0' }]) as unknown,
    });
    expect(email?.attachments).toEqual([
      expect.objectContaining({ bucket: 'private', contentType: 'application/pdf' }),
    ]);
    expect(vi.mocked(putObject)).toHaveBeenCalledTimes(1);
    // Kept under their own prefix (8-day lifecycle rule), not with the 2-day exports.
    const key = vi.mocked(putObject).mock.calls[0]?.[1];
    expect(key).toMatch(new RegExp(`^scheduled-reports/${row.userId.toString()}/`));
    expect(email?.attachments).toEqual([expect.objectContaining({ key })]);

    // The unsubscribe link removes the address; with nobody left the schedule pauses.
    const token = tokenFrom(email?.props.unsubscribeUrl);
    expect(
      (await request(app).post('/api/v1/public/report-links/unsubscribe').send({ token })).status,
    ).toBe(200);
    const after = await ReportScheduleModel.findById(row._id).lean();
    expect(after?.recipients.map((recipient) => recipient.email)).toEqual([
      'unconfirmed@example.com',
    ]);
    expect(after?.lastSentAt).toEqual(MONDAY_8AM);
  });

  it('pauses after 3 failed sends in a row and tells the owner', async () => {
    const row = await schedule();
    vi.mocked(putObject).mockRejectedValue(new Error('storage down'));
    try {
      for (const day of [14, 15, 16])
        expect(
          await sendSchedule(row._id.toString(), new Date(`2026-12-${String(day)}T02:30:00Z`)),
        ).toBe('failed');
    } finally {
      vi.mocked(putObject).mockReset();
      vi.mocked(putObject).mockResolvedValue(undefined);
    }
    const after = await ReportScheduleModel.findById(row._id).lean();
    expect(after).toMatchObject({ status: 'paused', pausedReason: 'failures', failures: 3 });
    expect(after?.lastError).toBe('storage down');
    expect(
      await NotificationModel.countDocuments({
        userId: row.userId,
        type: 'reports.schedule_paused',
      }),
    ).toBe(1);
    expect(sentEmails.filter((item) => 'scheduleName' in item.props)).toHaveLength(0);
  });

  it('signed links: confirm links expire, unsubscribe links do not', () => {
    const id = '0123456789abcdef01234567';
    const now = Date.now();
    const confirm = linkToken('confirm', id, 'a@example.com', now);
    expect(readLinkToken('confirm', confirm, now)).toEqual({
      scheduleId: id,
      email: 'a@example.com',
    });
    expect(readLinkToken('confirm', confirm, now + 8 * 86_400_000)).toBeNull();
    const leave = linkToken('unsubscribe', id, 'a@example.com', now);
    expect(readLinkToken('unsubscribe', leave, now + 365 * 86_400_000)).not.toBeNull();
    // A full stop kept by a mail app after a plain-text link still works.
    expect(readLinkToken('unsubscribe', `${leave}.`, now)).not.toBeNull();
  });
});
