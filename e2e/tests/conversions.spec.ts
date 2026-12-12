/**
 * Conversion tracking (M10, CNV-01 to CNV-04), on the local stack with the demo data:
 * the demo advertiser makes a conversion goal, then a pay-per-click banner campaign whose ad has
 * "Add click id to my link" on, and an admin approves it. A visitor on the demo publisher page
 * clicks the ad: the ad server's click redirect lands on the shop with `adsp_cid`, and the shop's
 * "thank you" page (the install code from the Conversions page) sends the conversion through
 * conv.js. The same order sent again through the image pixel is a duplicate. "Test my setup" shows
 * both, and after the rollup the reports show conversions, cost per conversion and ROAS.
 *
 * The shop is not a real website: the browser answers its https pages itself (route), so only the
 * ad server, the worker and the web app are real. The campaign bids high so that it wins the demo
 * ad space, and it is paused at the end so other tests see the usual CPM ads again.
 */
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import type { ObjectId } from 'mongodb';

import {
  DEMO,
  DEMO_PASSWORD,
  choose,
  closeDb,
  db,
  eventually,
  login,
  loginAsAdmin,
} from '../helpers';

const AD_SERVER = process.env.E2E_AD_SERVER_URL ?? 'http://localhost:4000';
// E2E_RUN reuses the goal and campaign of an earlier run (to rerun one step with --grep).
const RUN = process.env.E2E_RUN ?? Date.now().toString(36);
const GOAL = `E2E Order ${RUN}`;
const CAMPAIGN = `E2E Conversions ${RUN}`;
/** The banner's image description: tells this run's ad apart on the publisher page. */
const AD_ALT = `E2E conversion test ${RUN}`;
const SHOP = `https://shop-${RUN}.example`;
const LANDING = `${SHOP}/offer`;
const ORDER = `E2E-${RUN}-1`;
/** ₹50 per click: well above the demo CPM campaigns once the default CTR is applied. */
const BID_RUPEES = 50;
const VALUE_RUPEES = 1500;
/** A real visitor, not an automated one: the tag and the ad server drop automated traffic. */
const VISITOR_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BANNER = fileURLToPath(new URL('../fixtures/banner-300x250.png', import.meta.url));

test.describe.configure({ mode: 'serial' });
test.setTimeout(6 * 60_000);

const findGoal = async () => (await db()).collection('conversionGoals').findOne({ name: GOAL });
const findCampaign = async () => (await db()).collection('campaigns').findOne({ name: CAMPAIGN });

/** The snippets shown on the Conversions page, filled in by the "shop". */
const installCode = { everyPage: '', thankYou: '', pixel: '' };
let clickId = '';

test.afterAll(async () => {
  // A ₹50 CPC campaign left running would win the demo ad space in later runs (local data only).
  const campaign = await findCampaign();
  if (campaign && ['active', 'scheduled'].includes(String(campaign.status)))
    await (
      await db()
    )
      .collection('campaigns')
      .updateOne({ _id: campaign._id }, { $set: { status: 'paused', updatedAt: new Date() } });
  // An advertiser may have 20 active goals: archive this run's (past conversions stay counted).
  await (
    await db()
  )
    .collection('conversionGoals')
    .updateOne({ name: GOAL, status: 'active' }, { $set: { status: 'archived' } });
  await closeDb();
});

test('the advertiser makes a conversion goal and gets its install code', async ({ page }) => {
  const earlier = await findGoal();
  // Archived at the end of an earlier run (E2E_RUN): active again for this one.
  if (earlier)
    await (
      await db()
    )
      .collection('conversionGoals')
      .updateOne({ _id: earlier._id }, { $set: { status: 'active' } });
  await login(page, DEMO.advertiser, DEMO_PASSWORD);
  await page.goto('/advertiser/conversions');
  await expect(page.getByRole('heading', { name: 'Conversions', exact: true })).toBeVisible();
  if (!earlier) {
    await page.getByRole('button', { name: 'New goal' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New goal' });
    await dialog.getByLabel('Name').fill(GOAL);
    // A purchase that counts every order is the default.
    await expect(dialog.getByRole('combobox', { name: 'Type' })).toHaveText('Purchase');
    await expect(dialog.getByRole('radio', { name: /Every time/ })).toBeChecked();
    await dialog.getByRole('button', { name: 'Create goal' }).click();
    await expect(page.getByText('Goal created. Add the code to your website.')).toBeVisible();
  } else {
    await page.getByRole('tab', { name: 'Install code' }).click();
    await page.getByLabel('Goal', { exact: true }).click();
    await page.getByRole('option', { name: GOAL }).click();
  }
  const goal = await eventually(findGoal, 10_000, 'the goal');
  expect(goal.status).toBe('active');

  // Creating the goal opens its install code.
  await expect(page.getByRole('tab', { name: 'Install code' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText(`Goal: ${GOAL}`)).toBeVisible();
  const code = page.locator('pre code');
  installCode.everyPage = await code.filter({ hasText: 'conv.js' }).innerText();
  installCode.thankYou = await code.filter({ hasText: "adsp('convert'" }).innerText();
  expect(installCode.thankYou).toContain(String(goal.key));
  await page.getByRole('tab', { name: 'Pixel (no JavaScript)' }).click();
  installCode.pixel = await code.filter({ hasText: 'conv.gif' }).innerText();
  expect(installCode.pixel).toContain(`/ad/v1/conv.gif?g=${String(goal.key)}&c=CLICK_ID`);
});

test('the advertiser makes a pay-per-click campaign with the click id on', async ({ page }) => {
  test.skip(Boolean(await findCampaign()), 'Made by an earlier run (E2E_RUN)');
  await login(page, DEMO.advertiser, DEMO_PASSWORD);
  await page.goto('/advertiser/campaigns/new');

  // 1. Basics: banner, pay per click.
  await page.getByLabel('Campaign name').fill(CAMPAIGN);
  await page.getByRole('radio', { name: /Banner/ }).check();
  await page.getByRole('radio', { name: /CPC/ }).check();
  await page.getByLabel('Your bid (per click)').fill(String(BID_RUPEES));
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page).toHaveURL(/\/setup/);

  // 2. One 300×250 banner that lands on the shop, with the click id added to the link.
  await page.getByRole('button', { name: 'Add banner ad' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Ad name').fill('Conversions 300x250');
  await choose(page, 'Ad category', 'Fashion');
  await editor.getByLabel('Landing page').fill(LANDING);
  const clickIdSwitch = editor.getByRole('switch', { name: 'Add click id to my link' });
  await expect(clickIdSwitch).toBeChecked();
  await expect(editor.getByRole('combobox', { name: 'Sizes' })).toHaveText('1 selected');
  await editor.locator('input[type=file]').first().setInputFiles(BANNER);
  await expect(editor.getByRole('button', { name: 'Replace image' })).toBeVisible({
    timeout: 60_000,
  });
  await editor.getByLabel('Image description').fill(AD_ALT);
  await editor.getByRole('checkbox', { name: /ad content policy/ }).check();
  await editor.getByRole('button', { name: 'Add ad' }).click();
  await expect(page.getByText('Conversions 300x250').first()).toBeVisible();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // 3. Budget, starting now (the default start is the next full hour), 4. placement (all
  // websites).
  await page.locator('#total-budget').fill('2000');
  await page.locator('#daily-budget').fill('500');
  const nowIst = new Date(Date.now() - 2 * 60_000 + 330 * 60_000).toISOString().slice(0, 16);
  await page.getByLabel('Start (India time)').fill(nowIst);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // 5. Targeting: everyone, and report on the goal.
  const goals = page.getByRole('combobox', { name: /Conversion goals to report on/ });
  await goals.click();
  await page.keyboard.type(GOAL);
  await page.getByRole('option', { name: GOAL }).click();
  await page.keyboard.press('Escape');
  await expect(goals).toHaveText('1 selected');
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // 6. Review and submit.
  await expect(page.getByText('Review and submit').first()).toBeVisible();
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText(/Sent for review/)).toBeVisible();
  const campaign = await eventually(findCampaign, 10_000, 'the campaign');
  expect(campaign.status).toBe('pending_review');
  expect(campaign.pricingModel).toBe('cpc');
  expect(campaign.bidPaise).toBe(BID_RUPEES * 100);
  expect((campaign.conversionGoalIds as ObjectId[]).map(String)).toEqual([
    String((await findGoal())?._id),
  ]);
  const ad = await (await db()).collection('ads').findOne({ campaignId: campaign._id });
  expect(ad?.appendClickId).toBe(true);
});

test('an admin approves the ad and the campaign runs', async ({ page }) => {
  const campaign = await findCampaign();
  const ad = await (await db()).collection('ads').findOne({ campaignId: campaign?._id });
  test.skip(ad?.status !== 'pending_review', 'Approved by an earlier run (E2E_RUN)');
  await loginAsAdmin(page);
  await page.goto(`/admin/ads/${String(ad?._id)}`);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page
    .locator('[role=alertdialog], [role=dialog]')
    .getByRole('button', { name: 'Approve' })
    .click();
  await expect(page.getByText('Approved').first()).toBeVisible();
  const running = await eventually(
    async () => {
      const now = await findCampaign();
      return now?.status === 'active' ? now : null;
    },
    // Scheduled campaigns start with the job that runs every minute.
    150_000,
    'the campaign to run',
  );
  expect(running.status).toBe('active');
});

/** The shop's pages: a landing page and a "thank you" page with the install code. */
function shopPage(path: string, key: string): string {
  if (path.startsWith('/thank-you'))
    return `<!doctype html><html><head><title>Thank you</title>
${installCode.everyPage}
</head><body><h1>Thank you for your order</h1>
${installCode.thankYou.replace('value: 999', `value: ${String(VALUE_RUPEES)}`).replace('ORDER_ID', ORDER)}
</body></html>`;
  if (path.startsWith('/order-again')) {
    // The same order again, sent by the image pixel with the click id the shop kept.
    const pixel = installCode.pixel
      .replace('CLICK_ID', clickId)
      .replace('v=999', `v=${String(VALUE_RUPEES)}`)
      .replace('ORDER_ID', ORDER);
    return `<!doctype html><html><head><title>Order</title></head><body><h1>Order page</h1>${pixel}</body></html>`;
  }
  return `<!doctype html><html><head><title>Shop</title>
${installCode.everyPage}
</head><body><h1>Shop offer</h1><p data-goal="${key}">Welcome</p>
<a href="/thank-you">Buy now</a></body></html>`;
}

/** Waits for the conversion call's result in the hit log ("Test my setup" reads the same). */
async function hitFor(goalId: ObjectId, result: string, since: Date) {
  const hits = (await db()).collection('conversionHits');
  return eventually(
    async () => {
      const found = await hits.findOne({ goalId, at: { $gte: since }, result });
      if (found) return found;
      const other = await hits.findOne(
        { goalId, at: { $gte: since }, result: { $nin: ['counted', 'duplicate'] } },
        { sort: { at: -1 } },
      );
      if (other) throw new Error(`Conversion call logged as "${String(other.result)}"`);
      return null;
    },
    120_000,
    `a "${result}" conversion`,
  );
}

test('an ad click lands with adsp_cid; the conversion counts once, the repeat is a duplicate', async ({
  browser,
}) => {
  test.skip(!installCode.everyPage, 'Needs the install code from the first test');
  const database = await db();
  const goal = await findGoal();
  const campaign = await findCampaign();
  expect(campaign?.status).toBe('active');
  const site = await database.collection('sites').findOne({ domain: 'demo.localhost' });
  test.skip(!site, 'Run the M6 demo setup first (site demo.localhost)');
  const unit = await database
    .collection('adUnits')
    .findOne({ siteId: site?._id, format: 'banner', status: 'active' });
  expect(unit).toBeTruthy();

  // Locally the visitor and the publisher share one IP, and clicks from the publisher's own login
  // IPs are invalid (FRD-04): move the publisher's past logins elsewhere (as in happy-path).
  await database
    .collection('sessions')
    .updateMany({ userId: site?.publisherId }, { $set: { ipHash: 'e2e-elsewhere' } });

  const visitor = await browser.newContext({
    userAgent: VISITOR_UA,
    viewport: { width: 1366, height: 900 },
    // The shop (https) loads conv.js from the local ad server.
    permissions: ['local-network-access'],
  });
  await visitor.route(`${SHOP}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: shopPage(new URL(route.request().url()).pathname, String(goal?.key)),
    }),
  );
  const page = await visitor.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  // The ad server's snapshot picks up the new campaign within about 30 s (rebuilt in the
  // background by a request): open the page until this run's ad shows.
  const pageUrl = `http://demo.localhost:4600/?site=${String(site?.publicId)}&banner=${String(unit?.publicId)}&server=${encodeURIComponent(AD_SERVER)}`;
  const frame = page.frameLocator('#banner-slot iframe');
  const ourAd = frame.getByRole('img', { name: AD_ALT });
  await eventually(
    async () => {
      await page.goto(pageUrl);
      await page.locator('#banner-slot').scrollIntoViewIfNeeded();
      return ourAd
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => page.waitForTimeout(5_000).then(() => false));
    },
    150_000,
    'this run’s ad on the publisher page',
  );
  // Rendered (and viewable) first; a click faster than a second after rendering is invalid.
  await page.waitForTimeout(4_000);

  const since = new Date(Date.now() - 1_000);
  const [landing] = await Promise.all([
    visitor.waitForEvent('page'),
    frame.getByRole('link').click(),
  ]);
  await landing.waitForURL(/adsp_cid=/, { timeout: 30_000 });
  const landed = new URL(landing.url());
  expect(`${landed.origin}${landed.pathname}`).toBe(LANDING);
  clickId = landed.searchParams.get('adsp_cid') ?? '';
  expect(clickId).toMatch(/^[A-Za-z0-9_-]{16,32}$/);
  await expect(landing.getByRole('heading', { name: 'Shop offer' })).toBeVisible();

  const click = await eventually(
    () => database.collection('events').findOne({ type: 'click', clickId }),
    90_000,
    'the click to be stored',
  );
  expect(click.invalidReason).toBeUndefined();
  expect(String(click.campaignId)).toBe(String(campaign?._id));
  expect(click.costMicros).toBe(BID_RUPEES * 100 * 10_000);

  // The visitor buys: conv.js on the "thank you" page sends the conversion (cookie from landing).
  await landing.getByRole('link', { name: 'Buy now' }).click();
  await expect(landing.getByRole('heading', { name: 'Thank you for your order' })).toBeVisible();
  const counted = await hitFor(goal?._id as ObjectId, 'counted', since);
  expect(counted).toMatchObject({ source: 'script', valuePaise: VALUE_RUPEES * 100 });
  expect(String(counted.campaignId)).toBe(String(campaign?._id));

  // The same order id again (pixel): not counted twice.
  await landing.goto(`${SHOP}/order-again`);
  const duplicate = await hitFor(goal?._id as ObjectId, 'duplicate', since);
  expect(duplicate.source).toBe('pixel');
  expect(
    await database
      .collection('events')
      .countDocuments({ type: 'conversion', clickId, goalId: goal?._id }),
  ).toBe(1);
  await visitor.close();
});

/** This run's click id (from the step before, or from the database when rerun with E2E_RUN). */
async function ourClickId(): Promise<string> {
  if (clickId) return clickId;
  const campaign = await findCampaign();
  const click = await (
    await db()
  )
    .collection('events')
    .findOne({ type: 'click', campaignId: campaign?._id, clickId: { $exists: true } });
  clickId = String(click?.clickId ?? '');
  return clickId;
}

test('"Test my setup" shows the counted conversion and the duplicate', async ({ page }) => {
  test.skip(!(await ourClickId()), 'Needs the ad click from the step before');
  await login(page, DEMO.advertiser, DEMO_PASSWORD);
  await page.goto('/advertiser/conversions');
  await page.getByRole('tab', { name: 'Test my setup' }).click();
  await page.getByLabel('Goal', { exact: true }).click();
  await page.getByRole('option', { name: GOAL }).click();

  // By the badge: the duplicate's hint says "Already counted".
  const rows = page.getByRole('row');
  const counted = rows.filter({ has: page.getByText('Counted', { exact: true }) });
  await expect(counted).toHaveCount(1, { timeout: 30_000 });
  await expect(counted).toContainText(CAMPAIGN);
  await expect(counted).toContainText(`…${clickId.slice(-6)}`);
  await expect(counted).toContainText('Script');
  await expect(counted).toContainText('₹1,500.00');
  const duplicate = rows.filter({ has: page.getByText('Duplicate', { exact: true }) });
  await expect(duplicate).toHaveCount(1);
  await expect(duplicate).toContainText('Pixel');
  await expect(duplicate).toContainText('same order id');
});

/** The value of a KPI card on the reports page. */
const kpi = (page: Page, label: string) =>
  page
    .locator('p')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=../following-sibling::p[1]');

test('after the rollup the reports show conversions, cost per conversion and ROAS', async ({
  page,
}) => {
  test.skip(!(await ourClickId()), 'Needs the conversion from the step before');
  const campaign = await findCampaign();
  // The rollup runs every minute, for events older than 30 s.
  await eventually(
    async () =>
      (await db())
        .collection('statsDaily')
        .findOne({ campaignId: campaign?._id, conversions: { $gte: 1 } }),
    240_000,
    'the rollup to count the conversion',
  );

  await login(page, DEMO.advertiser, DEMO_PASSWORD);
  await page.goto(`/advertiser/reports?campaignId=${String(campaign?._id)}`);
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
  const spend = `₹${String(BID_RUPEES)}.00`;
  await expect(kpi(page, 'Conversions')).toHaveText('1');
  await expect(kpi(page, 'Spend')).toHaveText(spend);
  await expect(kpi(page, 'Cost per conversion')).toHaveText(spend);
  await expect(kpi(page, 'Conversion value')).toHaveText('₹1,500.00');
  await expect(kpi(page, 'ROAS')).toHaveText(`${(VALUE_RUPEES / BID_RUPEES).toFixed(2)}×`);

  // The campaign row has the conversion columns.
  const row = page.getByRole('row').filter({ hasText: CAMPAIGN });
  await expect(row).toContainText('₹1,500.00');
  await expect(row).toContainText('30.00×');

  // Filtered by the goal, the numbers are the same.
  await page.getByLabel(/^Conversion goal/).click();
  await page.getByRole('option', { name: GOAL }).click();
  await expect(page).toHaveURL(/goalId=/);
  await expect(kpi(page, 'Conversions')).toHaveText('1');
  await expect(kpi(page, 'ROAS')).toHaveText('30.00×');

  // Pause the campaign so it stops winning the demo ad space (afterAll does it otherwise).
  if ((await findCampaign())?.status === 'active') {
    await page.goto(`/advertiser/campaigns/${String(campaign?._id)}`);
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByText('Campaign paused')).toBeVisible();
  }
});
