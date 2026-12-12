/**
 * Scheduled email reports (M10, RPX-04), on the local stack with the demo data:
 * the demo advertiser schedules the report on screen ("Email me this report") for the account
 * email and one more address. The other address gets a confirmation email (Mailpit) and confirms
 * on the /report-email page, signed out. The send that the 08:00 IST job would queue is queued now
 * for the running worker; both addresses get the report with the file attached, and the
 * unsubscribe link in the email removes the other address.
 *
 * Confirmation emails are limited to 3 per address and 20 per account a day: each run uses a new
 * random address, and the schedule is deleted at the end (an account may have only a few).
 */
import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import {
  DEMO,
  DEMO_PASSWORD,
  closeDb,
  countEmails,
  db,
  eventually,
  latestEmail,
  linkIn,
  login,
  queueScheduledReport,
} from '../helpers';

const RUN = process.env.E2E_RUN ?? Date.now().toString(36);
const SCHEDULE = `E2E daily ${RUN}`;
const EXTRA = `e2e-report-${RUN}-${randomBytes(3).toString('hex')}@example.com`;
const CONFIRM_SUBJECT = /wants to send you Adspherio reports/;
const REPORT_SUBJECT = new RegExp(`^${SCHEDULE}: Adspherio report for `);

test.describe.configure({ mode: 'serial' });
test.setTimeout(3 * 60_000);

interface Schedule {
  name: string;
  frequency: string;
  format: string;
  status: string;
  query: Record<string, unknown>;
  recipients: { email: string; confirmedAt?: Date }[];
  lastSentAt?: Date;
  failures: number;
}
const findSchedule = async () =>
  (await db()).collection<Schedule>('reportSchedules').findOne({ name: SCHEDULE });
const recipient = (schedule: Schedule | null, email: string) =>
  schedule?.recipients.find((r) => r.email === email);

test.afterAll(async () => {
  await (await db()).collection('reportSchedules').deleteMany({ name: SCHEDULE });
  await closeDb();
});

test('the advertiser schedules the report for the account email and one more', async ({ page }) => {
  await login(page, DEMO.advertiser, DEMO_PASSWORD);
  await page.goto('/advertiser/reports');
  await page.getByRole('button', { name: 'Email me this report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Email me this report' });
  await dialog.getByLabel('Name').fill(SCHEDULE);
  await dialog.getByRole('radio', { name: 'Daily' }).check();
  await expect(dialog.getByRole('combobox', { name: 'Day' })).toBeDisabled();
  await dialog.getByRole('radio', { name: 'CSV' }).check();
  // The account email is there to start with.
  await expect(dialog.getByRole('textbox', { name: 'Email address 1', exact: true })).toHaveValue(
    DEMO.advertiser,
  );
  await dialog.getByRole('button', { name: 'Add an address' }).click();
  await dialog.getByRole('textbox', { name: 'Email address 2', exact: true }).fill(EXTRA);
  await expect(
    dialog.getByText('We email the other addresses a link to confirm.', { exact: false }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Schedule report' }).click();
  await expect(
    page.getByText('Report scheduled. We emailed the other addresses to confirm first.'),
  ).toBeVisible();

  const schedule = await eventually(findSchedule, 10_000, 'the schedule');
  expect(schedule).toMatchObject({ frequency: 'daily', format: 'csv', status: 'active' });
  expect(schedule.query).toMatchObject({ groupBy: 'campaign' });

  // Settings → Email reports: the other address waits for its confirmation.
  await page.goto('/settings/email-reports');
  const item = page.getByRole('listitem').filter({ hasText: SCHEDULE });
  await expect(item).toContainText('Every day');
  await expect(item).toContainText('CSV');
  const sentTo = item.getByRole('list', { name: 'Sent to' });
  await expect(sentTo.getByRole('listitem').filter({ hasText: DEMO.advertiser })).not.toContainText(
    'Waiting for confirmation',
  );
  await expect(sentTo.getByRole('listitem').filter({ hasText: EXTRA })).toContainText(
    'Waiting for confirmation',
  );
});

test('the other address confirms from the email, signed out', async ({ page }) => {
  const email = await latestEmail(EXTRA, CONFIRM_SUBJECT);
  expect(email.Subject).toContain('wants to send you Adspherio reports');
  // Only the address added gets one; the account email needs no confirmation.
  expect(await countEmails(DEMO.advertiser, new RegExp(`${SCHEDULE}`))).toBe(0);

  const link = linkIn(email, '/report-email');
  expect(link).toContain('action=confirm');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Get Adspherio reports by email' })).toBeVisible();
  // Nothing happens on opening the link (mail scanners open links).
  expect(recipient(await findSchedule(), EXTRA)?.confirmedAt).toBeUndefined();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'Confirmed' })).toBeVisible();
  expect(recipient(await findSchedule(), EXTRA)?.confirmedAt).toBeTruthy();

  // A link that was tampered with is refused.
  await page.goto(`${link.slice(0, -4)}AAAA`);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
});

test('the report is sent with the file attached, and the unsubscribe link works', async ({
  page,
  browser,
}) => {
  const schedule = await findSchedule();
  expect(schedule).toBeTruthy();
  await queueScheduledReport(String(schedule?._id));

  const report = await latestEmail(EXTRA, REPORT_SUBJECT, 90_000);
  expect(report.Text).toContain('The full report is attached as a CSV file.');
  expect(report.Attachments).toHaveLength(1);
  expect(report.Attachments?.[0]).toMatchObject({ ContentType: expect.stringMatching(/csv/) });
  expect(report.Attachments?.[0]?.FileName).toMatch(
    /^adspherio-daily-report-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  // The account email gets it too.
  const own = await latestEmail(DEMO.advertiser, REPORT_SUBJECT, 60_000);
  expect(own.Attachments).toHaveLength(1);
  const sent = await eventually(
    async () => ((await findSchedule())?.lastSentAt ? findSchedule() : null),
    20_000,
    'the schedule to be marked sent',
  );
  expect(sent.failures).toBe(0);

  // The other address leaves through the link in its email (signed out).
  const unsubscribe = linkIn(report, '/report-email?action=unsubscribe');
  await page.goto(unsubscribe);
  await expect(page.getByRole('heading', { name: 'Stop this report email' })).toBeVisible();
  await page.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(page.getByRole('heading', { name: 'Unsubscribed' })).toBeVisible();
  const left = await findSchedule();
  expect(left?.recipients.map((r) => r.email)).toEqual([DEMO.advertiser]);
  expect(left?.status).toBe('active');

  // The advertiser sees only the account email on the schedule now.
  const context = await browser.newContext();
  const owner = await context.newPage();
  await login(owner, DEMO.advertiser, DEMO_PASSWORD);
  await owner.goto('/settings/email-reports');
  const item = owner.getByRole('listitem').filter({ hasText: SCHEDULE });
  await expect(item).toContainText(DEMO.advertiser);
  await expect(item).not.toContainText(EXTRA);
  await expect(item).not.toContainText('last sent not yet');

  // Deleting it from Settings.
  await item.getByRole('button', { name: `Actions for ${SCHEDULE}` }).click();
  await owner.getByRole('menuitem', { name: 'Delete…' }).click();
  await owner
    .locator('[role=alertdialog], [role=dialog]')
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(owner.getByText('Email report deleted')).toBeVisible();
  expect(await findSchedule()).toBeNull();
  await context.close();
});
