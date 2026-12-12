/** Plan 12 batch 2: period comparison, saved report views (RPX-02) and PDF reports (RPX-03). */
import { MAX_REPORT_VIEWS, Role, istDayKey } from '@adspherio/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '@/config/env';
import { closeRedis } from '@/lib/redis';
import { startSession } from '@/modules/auth/auth.service';
import { EventModel } from '@/modules/events/event.model';
import { pdfSummary } from '@/modules/reports/reportPdf';
import { clearReportCache } from '@/modules/reports/reports.service';
import { ReportViewModel } from '@/modules/reports/reportView.model';
import { rollUpEvents } from '@/modules/stats/rollup.service';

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

describe.skipIf(!redisUp)('compare with the previous period (RPX-02)', () => {
  it('returns the previous totals and a date series aligned by offset', async () => {
    const pub = await createPublisherSite();
    const live = await createLiveCampaign();
    const shown = (at: Date) => ({
      type: 'rendered',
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
      geo: { countryCode: 'IN', stateCode: 'RJ' },
      device: 'mobile',
      os: 'android',
      expiresAt: new Date(Date.now() + DAY),
    });
    const now = new Date(Date.now() - 120_000);
    const dayBefore = new Date(now.getTime() - DAY);
    await EventModel.insertMany([
      ...Array.from({ length: 4 }, () => shown(now)),
      ...Array.from({ length: 2 }, () => shown(dayBefore)),
    ]);
    // Both days at once (a scheduled run covers a limited window).
    await rollUpEvents({ at: { $lte: new Date() } });

    const today = istDayKey(now);
    const yesterday = istDayKey(dayBefore);
    const res = await request(app)
      .get(`/api/v1/reports?from=${today}&to=${today}&groupBy=date&compare=previous`)
      .set(await bearer(live.advertiser));
    expect(res.status).toBe(200);
    expect(res.body.data.totals.impressions).toBe(4);
    expect(res.body.data.previous).toMatchObject({
      from: yesterday,
      to: yesterday,
      totals: { impressions: 2 },
    });
    expect(res.body.data.previous.series).toEqual([
      expect.objectContaining({ key: yesterday, impressions: 2 }),
    ]);

    // Other groupings get the previous totals only.
    const byCampaign = await request(app)
      .get(`/api/v1/reports?from=${today}&to=${today}&groupBy=campaign&compare=previous`)
      .set(await bearer(live.advertiser));
    expect(byCampaign.body.data.previous).toMatchObject({
      totals: { impressions: 2 },
      series: null,
    });
  });
});

describe('saved report views (RPX-02)', () => {
  const query = { from: '2026-12-01', to: '2026-12-07', groupBy: 'campaign' };

  it('saves, lists, renames and deletes; other users never see them', async () => {
    const owner = await createUser({ email: 'views@example.com', role: Role.Advertiser });
    const other = await createUser({ email: 'other@example.com', role: Role.Advertiser });
    const headers = await bearer(owner);

    const made = await request(app)
      .post('/api/v1/reports/views')
      .set(headers)
      .send({ name: 'Weekly by campaign', query: { ...query, page: 3, sort: '-clicks' } });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({
      name: 'Weekly by campaign',
      query: { ...query, sort: '-clicks', page: 1 },
    });
    const id = made.body.data.id as string;

    const list = await request(app).get('/api/v1/reports/views').set(headers);
    expect(list.body.data).toHaveLength(1);
    expect(
      (
        await request(app)
          .get('/api/v1/reports/views')
          .set(await bearer(other))
      ).body.data,
    ).toEqual([]);

    const renamed = await request(app)
      .put(`/api/v1/reports/views/${id}`)
      .set(headers)
      .send({ name: 'By campaign', query: { ...query, groupBy: 'date' } });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ name: 'By campaign', query: { groupBy: 'date' } });

    const foreign = await request(app)
      .put(`/api/v1/reports/views/${id}`)
      .set(await bearer(other))
      .send({ name: 'Mine now', query });
    expect(foreign.status).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v1/reports/views/${id}`)
          .set(await bearer(other))
      ).status,
    ).toBe(404);

    expect((await request(app).delete(`/api/v1/reports/views/${id}`).set(headers)).status).toBe(
      204,
    );
    expect(await ReportViewModel.countDocuments()).toBe(0);
  });

  it('checks the query and allows at most 30 views', async () => {
    const owner = await createUser({ email: 'many@example.com', role: Role.Publisher });
    const headers = await bearer(owner);
    const bad = await request(app)
      .post('/api/v1/reports/views')
      .set(headers)
      .send({ name: 'Broken', query: { ...query, from: '2026-12-09' } });
    expect(bad.status).toBe(400);

    await ReportViewModel.insertMany(
      Array.from({ length: MAX_REPORT_VIEWS }, (_, n) => ({
        userId: owner._id,
        name: `View ${String(n)}`,
        query,
      })),
    );
    const full = await request(app)
      .post('/api/v1/reports/views')
      .set(headers)
      .send({ name: 'One more', query });
    expect(full.status).toBe(400);
  });
});

/** Reads the info `/Subject` string (an indirect object; UTF-16 when not ASCII). */
function pdfSubject(bytes: Buffer): string {
  const text = bytes.toString('latin1');
  const ref = /\/Subject (\d+) 0 R/.exec(text)?.[1];
  if (!ref) return '';
  const marker = `\n${ref} 0 obj\n(`;
  const start = text.indexOf(marker);
  if (start < 0) return '';
  let raw = '';
  for (let i = start + marker.length; i < text.length; i += 1) {
    const char = text[i] ?? '';
    if (char === ')') break;
    if (char === '\\') {
      i += 1;
      const next = text[i] ?? '';
      const octal = /^[0-7]{1,3}/.exec(text.slice(i, i + 3))?.[0];
      if (octal) {
        raw += String.fromCharCode(parseInt(octal, 8));
        i += octal.length - 1;
      } else
        raw +=
          ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[next] ?? next;
    } else raw += char;
  }
  const buffer = Buffer.from(raw, 'latin1');
  if (buffer[0] === 0xfe && buffer[1] === 0xff)
    return buffer.subarray(2).swap16().toString('utf16le');
  return raw;
}

describe.skipIf(!redisUp)('PDF reports (RPX-03)', () => {
  it('downloads a PDF whose totals equal the JSON report', async () => {
    const pub = await createPublisherSite();
    const live = await createLiveCampaign({ pricingModel: 'cpm', bidPaise: 5_000 });
    const at = new Date(Date.now() - 120_000);
    await EventModel.insertMany(
      Array.from({ length: 7 }, (_, n) => ({
        type: n < 5 ? 'rendered' : 'click',
        at,
        impressionId: `imp-pdf-${String(n)}`,
        advertiserId: live.advertiser._id,
        campaignId: live.campaign._id,
        adId: live.ad._id,
        publisherId: pub.publisher._id,
        siteId: pub.site._id,
        adUnitId: pub.unit._id,
        pricingModel: 'cpm',
        billable: n === 0,
        costMicros: n === 0 ? 1_234_500_000 : 0,
        geo: { countryCode: 'IN', stateCode: 'RJ' },
        device: 'mobile',
        os: 'android',
        expiresAt: new Date(Date.now() + DAY),
      })),
    );
    await rollUpEvents({ at: { $lte: new Date() } });
    const day = istDayKey(at);
    const headers = await bearer(live.advertiser);
    const json = await request(app)
      .get(`/api/v1/reports?from=${day}&to=${day}&groupBy=date`)
      .set(headers);
    const pdf = await request(app)
      .get(`/api/v1/reports/export?from=${day}&to=${day}&groupBy=date&format=pdf`)
      .set(headers)
      .buffer(true)
      .parse((res, done) => {
        const parts: Buffer[] = [];
        res.on('data', (chunk: Buffer) => parts.push(chunk));
        res.on('end', () => done(null, Buffer.concat(parts)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('.pdf');
    const bytes = pdf.body as Buffer;
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');

    const expected = pdfSummary(json.body.data.totals, 'advertiser');
    expect(expected).toEqual([
      { label: 'Impressions', value: '5' },
      { label: 'Clicks', value: '2' },
      { label: 'Spend', value: '₹1,234.50' },
      { label: 'Conversions', value: '0' },
    ]);
    expect(pdfSubject(bytes)).toBe(
      expected.map((card) => `${card.label}: ${card.value}`).join(' | '),
    );
  });
});
