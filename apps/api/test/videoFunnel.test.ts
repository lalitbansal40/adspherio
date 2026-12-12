/** Video funnel (RPX-05, plan 12 C16) and the mute / unmute rollup counts. */
import { Role, istDayKey } from '@adspherio/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '@/config/env';
import { closeRedis } from '@/lib/redis';
import { AdModel } from '@/modules/ads/ad.model';
import { startSession } from '@/modules/auth/auth.service';
import { EventModel } from '@/modules/events/event.model';
import { clearReportCache } from '@/modules/reports/reports.service';
import { watchedShare } from '@/modules/reports/videoFunnel.service';
import { rollUpEvents } from '@/modules/stats/rollup.service';
import { StatsDailyModel } from '@/modules/stats/statsDaily.model';

import { createLiveCampaign, createPublisherSite } from './helpers/serving';
import { isReachable, warnSkipped } from './helpers/services';
import { createUser, resetTestDb, startTestDb, stopTestDb, testApp } from './helpers/testApp';

vi.mock('@/jobs/queues', async (importOriginal) =>
  (await import('./helpers/emailQueueMock')).mockEmailQueue(await importOriginal()),
);

const redisUp = await isReachable(env.REDIS_URL, 6379);
if (!redisUp) warnSkipped('Redis', env.REDIS_URL);

const app = testApp();
const ctx = { actorRole: 'system' as const, ip: '127.0.0.1', ipHash: 'x', userAgent: 'test' };
const DAY = 86_400_000;

beforeAll(startTestDb, 120_000);
afterAll(async () => {
  await stopTestDb();
  if (redisUp) await closeRedis();
});
beforeEach(async () => {
  await resetTestDb();
  clearReportCache();
});

const bearer = async (user: Awaited<ReturnType<typeof createUser>>) => ({
  Authorization: `Bearer ${(await startSession(user, ctx)).accessToken}`,
});

/** One ad on one site with a known mix of stored video events, rolled up. */
async function funnelSetup() {
  const pub = await createPublisherSite();
  const live = await createLiveCampaign();
  const at = new Date(Date.now() - 120_000);
  const event = (type: string, extra: Record<string, unknown> = {}) => ({
    type,
    at,
    impressionId: `imp-${Math.random().toString(36).slice(2)}`,
    advertiserId: live.advertiser._id,
    campaignId: live.campaign._id,
    adId: live.ad._id,
    publisherId: pub.publisher._id,
    siteId: pub.site._id,
    adUnitId: pub.unit._id,
    pricingModel: live.campaign.pricingModel,
    billable: false,
    costMicros: 0,
    geo: { countryCode: 'IN', stateCode: 'MH' },
    device: 'mobile',
    os: 'android',
    expiresAt: new Date(Date.now() + DAY),
    ...extra,
  });
  const many = (type: string, n: number) => Array.from({ length: n }, () => event(type));
  await EventModel.insertMany([
    ...many('rendered', 12),
    ...many('video_start', 10),
    ...many('video_q25', 8),
    ...many('video_q50', 6),
    ...many('video_q75', 4),
    ...many('video_complete', 2),
    ...many('video_view', 5),
    ...many('video_skip', 3),
    ...many('video_mute', 2),
    ...many('video_unmute', 1),
    // Invalid traffic never counts.
    event('video_start', { invalidReason: 'datacenter_ip' }),
    event('video_mute', { invalidReason: 'datacenter_ip' }),
  ]);
  await rollUpEvents({ at: { $lte: new Date() } });
  return { ...pub, ...live, event, day: istDayKey(at) };
}

const EXPECTED_TOTALS = {
  starts: 10,
  q25: 8,
  q50: 6,
  q75: 4,
  completes: 2,
  views: 5,
  skips: 3,
  mutes: 2,
  unmutes: 1,
  viewRate: 0.5,
  completionRate: 0.2,
};
const ZERO_TOTALS = {
  starts: 0,
  q25: 0,
  q50: 0,
  q75: 0,
  completes: 0,
  views: 0,
  skips: 0,
  mutes: 0,
  unmutes: 0,
  viewRate: null,
  completionRate: null,
  averageWatchedShare: null,
  averageWatchSeconds: null,
};

describe('watched share estimate', () => {
  const sums = (s: number, a: number, b: number, c: number, d: number) => ({
    videoStarts: s,
    videoQ25: a,
    videoQ50: b,
    videoQ75: c,
    videoCompletes: d,
    videoViews: 0,
    videoSkips: 0,
    videoMutes: 0,
    videoUnmutes: 0,
  });

  it('counts each drop-off at the middle of its stretch and completes as whole', () => {
    expect(watchedShare(sums(10, 8, 6, 4, 2))).toBeCloseTo(0.6);
    expect(watchedShare(sums(4, 4, 4, 4, 4))).toBe(1);
    expect(watchedShare(sums(4, 0, 0, 0, 0))).toBeCloseTo(0.125);
    expect(watchedShare(sums(0, 0, 0, 0, 0))).toBeNull();
    // Out-of-order counts (a late quartile event) never go negative or above 1.
    expect(watchedShare(sums(2, 3, 3, 3, 3))).toBe(1);
  });
});

describe.skipIf(!redisUp)('video funnel (RPX-05)', () => {
  it('matches the stored video events after a rollup, with ad and site rows', async () => {
    const setup = await funnelSetup();
    const headers = await bearer(setup.advertiser);
    const base = `/api/v1/reports/video-funnel?from=${setup.day}&to=${setup.day}`;

    const total = await request(app).get(base).set(headers);
    expect(total.status).toBe(200);
    expect(total.body.data).toMatchObject({
      from: setup.day,
      to: setup.day,
      totals: { ...EXPECTED_TOTALS, averageWatchSeconds: null },
      rows: [],
    });
    expect(total.body.data.totals.averageWatchedShare).toBeCloseTo(0.6);

    // The rollup keeps the mute counts (invalid ones left out).
    const stored = await StatsDailyModel.find({ adId: setup.ad._id }).lean();
    expect(stored.reduce((n, row) => n + row.videoMutes, 0)).toBe(2);
    expect(stored.reduce((n, row) => n + row.videoUnmutes, 0)).toBe(1);

    const byAd = await request(app).get(`${base}&groupBy=ad`).set(headers);
    expect(byAd.body.data.rows).toEqual([
      expect.objectContaining({
        key: setup.ad._id.toString(),
        label: setup.ad.name,
        ...EXPECTED_TOTALS,
      }),
    ]);
    const bySite = await request(app).get(`${base}&groupBy=site`).set(headers);
    expect(bySite.body.data.rows).toEqual([
      expect.objectContaining({
        key: setup.site._id.toString(),
        label: setup.site.domain,
        starts: 10,
      }),
    ]);

    // A removed ad keeps its numbers under a placeholder name.
    await AdModel.deleteOne({ _id: setup.ad._id });
    const removed = await request(app).get(`${base}&groupBy=ad`).set(headers);
    expect(removed.body.data.rows[0].label).toBe(
      `Removed ad (${setup.ad._id.toString().slice(-6)})`,
    );
  });

  it('gives watch seconds for one ad with a known video length', async () => {
    const setup = await funnelSetup();
    const headers = await bearer(setup.advertiser);
    const base = `/api/v1/reports/video-funnel?from=${setup.day}&to=${setup.day}`;
    const forAd = `${base}&adId=${setup.ad._id.toString()}`;

    // Length unknown: no seconds.
    const unknown = await request(app).get(forAd).set(headers);
    expect(unknown.body.data.totals.averageWatchSeconds).toBeNull();

    await AdModel.updateOne({ _id: setup.ad._id }, { $set: { 'video.durationMs': 20_000 } });
    const known = await request(app).get(forAd).set(headers);
    expect(known.status).toBe(200);
    expect(known.body.data.totals.starts).toBe(10);
    expect(known.body.data.totals.averageWatchSeconds).toBeCloseTo(12);

    // Without an ad filter the total mixes videos: no seconds; per-ad rows use their own length.
    const all = await request(app).get(`${base}&groupBy=ad`).set(headers);
    expect(all.body.data.totals.averageWatchSeconds).toBeNull();
    expect(all.body.data.rows[0].averageWatchSeconds).toBeCloseTo(12);
  });

  it('is scoped like the reports: other accounts see an empty funnel', async () => {
    const setup = await funnelSetup();
    const day = setup.day;
    const base = `/api/v1/reports/video-funnel?from=${day}&to=${day}`;
    const other = await createLiveCampaign();
    const otherPub = await createPublisherSite();
    const admin = await createUser({
      email: 'funnel-admin@example.com',
      role: Role.Admin,
      twoFactorSecret: 'JBSWY3DPEHPK3PXP',
    });

    const foreign = await request(app)
      .get(`${base}&groupBy=ad&adId=${setup.ad._id.toString()}`)
      .set(await bearer(other.advertiser));
    expect(foreign.status).toBe(200);
    expect(foreign.body.data).toMatchObject({ totals: ZERO_TOTALS, rows: [] });

    // The publisher of the site sees the same funnel; another publisher sees nothing.
    const publisher = await request(app)
      .get(`${base}&groupBy=site`)
      .set(await bearer(setup.publisher));
    expect(publisher.body.data.totals).toMatchObject(EXPECTED_TOTALS);
    expect(publisher.body.data.rows).toHaveLength(1);
    const otherPublisher = await request(app)
      .get(base)
      .set(await bearer(otherPub.publisher));
    expect(otherPublisher.body.data.totals).toMatchObject(ZERO_TOTALS);
    // Publishers cannot list ads, as in the reports.
    const pubByAd = await request(app)
      .get(`${base}&groupBy=ad`)
      .set(await bearer(setup.publisher));
    expect(pubByAd.status).toBe(400);
    expect(pubByAd.body.error.details[0]).toMatchObject({ path: 'groupBy' });

    // Admins see everything and can narrow by advertiser; others' filters are ignored.
    const adminHeaders = await bearer(admin);
    expect((await request(app).get(base).set(adminHeaders)).body.data.totals.starts).toBe(10);
    expect(
      (
        await request(app)
          .get(`${base}&advertiserId=${other.advertiser._id.toString()}`)
          .set(adminHeaders)
      ).body.data.totals.starts,
    ).toBe(0);
    expect(
      (
        await request(app)
          .get(`${base}&advertiserId=${other.advertiser._id.toString()}`)
          .set(await bearer(setup.advertiser))
      ).body.data.totals.starts,
    ).toBe(10);
  });

  it('refuses too long ranges and bad queries', async () => {
    const user = await createUser({ email: 'funnel-range@example.com', role: Role.Advertiser });
    const headers = await bearer(user);
    const long = await request(app)
      .get('/api/v1/reports/video-funnel?from=2025-01-01&to=2026-12-01')
      .set(headers);
    expect(long.status).toBe(400);
    expect(long.body.error.details[0]).toMatchObject({ path: 'from' });
    const backwards = await request(app)
      .get('/api/v1/reports/video-funnel?from=2026-12-02&to=2026-12-01')
      .set(headers);
    expect(backwards.status).toBe(400);
    const badGroup = await request(app)
      .get('/api/v1/reports/video-funnel?from=2026-12-01&to=2026-12-01&groupBy=campaign')
      .set(headers);
    expect(badGroup.status).toBe(400);
    expect(
      (await request(app).get('/api/v1/reports/video-funnel?from=2026-12-01&to=2026-12-01')).status,
    ).toBe(401);
  });

  it('adds new mutes to rows written before the field existed', async () => {
    const setup = await funnelSetup();
    // Rows from before RPX-05 have no mute fields.
    await StatsDailyModel.collection.updateMany(
      { adId: setup.ad._id },
      { $unset: { videoMutes: '', videoUnmutes: '' } },
    );
    await EventModel.insertMany([setup.event('video_mute', { impressionId: 'imp-late-mute' })]);
    await rollUpEvents({ impressionId: 'imp-late-mute' });

    const res = await request(app)
      .get(`/api/v1/reports/video-funnel?from=${setup.day}&to=${setup.day}`)
      .set(await bearer(setup.advertiser));
    expect(res.body.data.totals).toMatchObject({ starts: 10, mutes: 1, unmutes: 0 });
  });
});
