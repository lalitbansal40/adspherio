/** Plan 09 batch 2: report pages, dashboards and the fraud dashboard. */
import type { Me, ReportMetrics, ReportResult } from '@adspherio/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionForTests } from '@/lib/auth/session';
import { queryClient } from '@/lib/queryClient';
import { routes } from '@/router';

const user = (role: Me['role']): Me => ({
  id: '1',
  email: `${role}@example.com`,
  name: 'Riya Sharma',
  phone: '+919876543210',
  role,
  status: 'active',
  isSuperAdmin: false,
  emailVerified: true,
  pendingEmail: null,
  twoFactorEnabled: true,
  twoFactorSetupRequired: false,
  rejection: null,
  suspension: null,
  createdAt: '2026-12-01T00:00:00.000Z',
});

const json = (data: unknown, status = 200) =>
  Promise.resolve(Response.json({ success: true, data }, { status }));

const metrics = (over: Partial<ReportMetrics> = {}): ReportMetrics => ({
  impressions: 1_200,
  viewableImpressions: 1_000,
  clicks: 25,
  videoStarts: 0,
  videoQ25: 0,
  videoQ50: 0,
  videoQ75: 0,
  videoCompletes: 0,
  videoViews: 0,
  videoSkips: 0,
  invalidImpressions: 40,
  invalidClicks: 3,
  spendPaise: 2_300,
  publisherRevenuePaise: 1_610,
  platformRevenuePaise: 0,
  requests: null,
  filled: null,
  ctr: 0.025,
  avgCpmPaise: 2_300,
  avgCpcPaise: 92,
  viewRate: null,
  ecpmPaise: 1_341.67,
  fillRate: null,
  invalidRate: 0.032,
  conversions: null,
  conversionValuePaise: null,
  conversionRate: null,
  costPerConversionPaise: null,
  roas: null,
  ...over,
});

const report = (over: Partial<ReportResult> = {}): ReportResult => ({
  groupBy: 'campaign',
  from: '2026-12-02',
  to: '2026-12-08',
  rows: [{ key: 'c1', label: 'Winter Sale', ...metrics() }],
  totals: metrics(),
  meta: { page: 1, limit: 25, total: 1, totalPages: 1 },
  lastUpdated: '2026-12-08T05:00:00.000Z',
  ...over,
});

const calls: { url: string; init?: RequestInit }[] = [];
function mockApi(me: Me, extra: (url: string, init?: RequestInit) => Promise<Response> | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, ...(init ? { init } : {}) });
      if (url.endsWith('/auth/refresh'))
        return json({ accessToken: 't', expiresAt: new Date(Date.now() + 900_000).toISOString() });
      if (url.endsWith('/me')) return json(me);
      if (url.endsWith('/me/summary')) return json({ wallet: { availablePaise: 0 } });
      if (url.includes('/notifications/unread-count')) return json({ unread: 0 });
      return extra(url, init) ?? json([]);
    }),
  );
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  resetSessionForTests();
  queryClient.clear();
  calls.length = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('advertiser reports (RPT-02)', () => {
  it('shows KPIs, the breakdown table, invalid traffic filtered and last updated', async () => {
    mockApi(user('advertiser'), (url) => (url.includes('/reports?') ? json(report()) : null));
    renderAt('/advertiser/reports');
    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeTruthy();
    expect(await screen.findByText('Winter Sale')).toBeTruthy();
    expect(screen.getAllByText('2.5%').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹23.00').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/invalid impressions and clicks were filtered out and never charged/),
    ).toBeTruthy();
    expect(screen.getByText(/data can be 1–2 minutes behind/)).toBeTruthy();
    const reportCalls = calls.filter((call) => call.url.includes('/reports?'));
    expect(reportCalls.some((call) => call.url.includes('groupBy=campaign'))).toBe(true);
    expect(reportCalls.some((call) => call.url.includes('groupBy=date'))).toBe(true);
  });

  it('switches the breakdown tab', async () => {
    mockApi(user('advertiser'), (url) =>
      url.includes('/reports?') && url.includes('groupBy=device')
        ? json(
            report({ groupBy: 'device', rows: [{ key: 'mobile', label: 'Mobile', ...metrics() }] }),
          )
        : url.includes('/reports?')
          ? json(report())
          : null,
    );
    renderAt('/advertiser/reports');
    await screen.findByText('Winter Sale');
    await userEvent.click(screen.getByRole('tab', { name: 'Device' }));
    expect(await screen.findByText('Mobile')).toBeTruthy();
  });
});

describe('publisher home (PUB-06)', () => {
  it('shows estimated earnings, the balance and alerts', async () => {
    mockApi(user('publisher'), (url) => {
      if (url.endsWith('/publisher/dashboard'))
        return json({
          earnings: {
            todayPaise: 1_610,
            yesterdayPaise: 2_000,
            last7Paise: 9_000,
            monthPaise: 20_000,
          },
          last7: { impressions: 5_000, clicks: 90, ctr: 0.018, ecpmPaise: 1_800, fillRate: 0.62 },
          last30: [],
          topSites: [
            { id: 's1', label: 'technewsdaily.example', earningsPaise: 9_000, impressions: 5_000 },
          ],
          topUnits: [],
          balance: { pendingPaise: 20_000, availablePaise: 0, onHoldPaise: 0, paidPaise: 0 },
          alerts: [
            {
              kind: 'kyc_needed',
              level: 'info',
              text: 'Add your PAN and bank details (KYC) before your first payout.',
              link: '/settings',
            },
          ],
          lastUpdated: '2026-12-08T05:00:00.000Z',
        });
      if (url.endsWith('/publisher/sites')) return json([]);
      return null;
    });
    renderAt('/publisher');
    expect(await screen.findByText('₹16.10')).toBeTruthy();
    expect(screen.getByText('62%')).toBeTruthy();
    expect(screen.getByText('technewsdaily.example')).toBeTruthy();
    expect(screen.getByText(/before your first payout/)).toBeTruthy();
  });
});

describe('fraud dashboard (FRD-06)', () => {
  it('lists open alerts and holds a publisher’s earnings', async () => {
    mockApi(user('admin'), (url, init) => {
      if (url.includes('/admin/fraud/overview'))
        return json({
          days: 7,
          totals: {
            impressions: 120,
            invalidImpressions: 100,
            clicks: 4,
            invalidClicks: 9,
            invalidRate: 0.45,
          },
          trend: [],
          sites: [
            {
              id: 's1',
              label: 'spammy.example',
              publisherId: 'p1',
              status: 'approved',
              impressions: 120,
              invalidImpressions: 100,
              clicks: 4,
              invalidClicks: 9,
              invalidRate: 0.45,
            },
          ],
          publishers: [
            {
              id: 'p1',
              label: 'Spammy Media',
              impressions: 120,
              invalidImpressions: 100,
              clicks: 4,
              invalidClicks: 9,
              invalidRate: 0.45,
              earningsHold: null,
            },
          ],
          suspiciousIps: [
            { ipHash: 'abcdef123456', invalidEvents: 100, reasons: ['datacenter_ip'], sites: 1 },
          ],
          alerts: [
            {
              id: 'a1',
              type: 'ivt_spike',
              severity: 'high',
              siteId: 's1',
              site: 'spammy.example',
              metrics: { invalidPercent: 45 },
              status: 'open',
              createdAt: '2026-12-08T05:00:00.000Z',
            },
          ],
        });
      if (url.includes('/earnings-hold') && init?.method === 'POST')
        return Promise.resolve(new Response(null, { status: 204 }));
      return null;
    });
    renderAt('/admin/fraud');
    expect(await screen.findByText('Invalid traffic spike')).toBeTruthy();
    expect(screen.getAllByText('45%', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByText('abcdef123456…')).toBeTruthy();

    const row = screen.getByText('Spammy Media').closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: /actions/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hold earnings…' }));
    await userEvent.type(
      await screen.findByLabelText('Reason'),
      'Data-centre traffic under review',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hold earnings' }));
    await waitFor(() =>
      expect(
        calls.some((call) => call.url.includes('/admin/fraud/publishers/p1/earnings-hold')),
      ).toBe(true),
    );
    const sent = calls.find((call) => call.url.includes('/earnings-hold'));
    expect(JSON.parse(typeof sent?.init?.body === 'string' ? sent.init.body : '{}')).toEqual({
      hold: true,
      reason: 'Data-centre traffic under review',
    });
  });
});

describe('downloads (RPT-06)', () => {
  it('asks for a fresh link to a background export', async () => {
    mockApi(user('advertiser'), (url) =>
      url.includes('/reports/exports/') ? json({ url: 'https://storage.example/file.csv' }) : null,
    );
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    renderAt('/downloads/123e4567-e89b-12d3-a456-426614174000.csv');
    expect(await screen.findByRole('link', { name: /Download/ })).toBeTruthy();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://storage.example/file.csv'));
  });
});

describe('reports: conversions, compare, goals, views, PDF and email (RPX-01..04)', () => {
  const GOAL = 'a'.repeat(24);
  const withConversions = metrics({
    conversions: 5,
    conversionValuePaise: 5_750,
    conversionRate: 0.2,
    costPerConversionPaise: 460,
    roas: 2.5,
  });
  const reportFor = (url: string) =>
    json(
      report({
        totals: withConversions,
        rows: [{ key: 'c1', label: 'Winter Sale', ...withConversions }],
        ...(url.includes('compare=previous')
          ? {
              previous: {
                from: '2026-11-25',
                to: '2026-12-01',
                totals: { ...withConversions, clicks: 20, conversions: 4 },
                series: null,
              },
            }
          : {}),
      }),
    );
  const bodyOf = (match: string, method = 'POST') => {
    const sent = calls.find((call) => call.url.includes(match) && call.init?.method === method);
    return JSON.parse(typeof sent?.init?.body === 'string' ? sent.init.body : '{}') as Record<
      string,
      unknown
    >;
  };

  it('shows the conversion columns and KPIs to advertisers', async () => {
    mockApi(user('advertiser'), (url) => (url.includes('/reports?') ? reportFor(url) : null));
    renderAt('/advertiser/reports');
    expect(await screen.findByText('Winter Sale')).toBeTruthy();
    for (const header of ['Conversions', 'Conv. rate', 'Cost per conversion', 'Conversion value'])
      expect(screen.getAllByText(header).length).toBeGreaterThan(0);
    expect(screen.getByRole('columnheader', { name: /ROAS/ })).toBeTruthy();
    expect(screen.getAllByText('2.50×').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹57.50').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹4.60').length).toBeGreaterThan(0);
  });

  it('never shows conversions to publishers', async () => {
    mockApi(user('publisher'), (url) =>
      url.includes('/reports?')
        ? json(
            report({ groupBy: 'site', rows: [{ key: 's1', label: 'news.example', ...metrics() }] }),
          )
        : null,
    );
    renderAt('/publisher/reports');
    expect(await screen.findByText('news.example')).toBeTruthy();
    expect(screen.queryByText('Conversions')).toBeNull();
    expect(screen.queryByText('ROAS')).toBeNull();
    expect(screen.queryByLabelText(/Conversion goal/)).toBeNull();
  });

  it('compares with the previous period', async () => {
    mockApi(user('advertiser'), (url) => (url.includes('/reports?') ? reportFor(url) : null));
    const router = renderAt('/advertiser/reports?from=2026-12-02&to=2026-12-08');
    await screen.findByText('Winter Sale');
    await userEvent.click(screen.getByRole('switch', { name: 'Compare with previous period' }));
    await waitFor(() => expect(router.state.location.search).toContain('compare=previous'));
    // Clicks 25 against 20, conversions 5 against 4: both up 25%.
    expect((await screen.findAllByText('25%')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('vs 25 Nov – 1 Dec').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Up').length).toBeGreaterThan(0);
    expect(calls.some((call) => call.url.includes('compare=previous'))).toBe(true);
  });

  it('filters by goal only for the groupings that support it', async () => {
    mockApi(user('advertiser'), (url) => {
      if (url.includes('/advertiser/conversions/goals'))
        return json([{ id: GOAL, name: 'Purchase', status: 'active' }]);
      return url.includes('/reports?') ? reportFor(url) : null;
    });
    renderAt(`/advertiser/reports?goalId=${GOAL}`);
    await screen.findByText('Winter Sale');
    const goalCalls = () =>
      calls.filter((call) => call.url.includes('/reports?') && call.url.includes(`goalId=${GOAL}`));
    await waitFor(() => expect(goalCalls().length).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText('Purchase')).toBeTruthy();

    await userEvent.click(screen.getByRole('tab', { name: 'Device' }));
    expect(await screen.findByText(/The goal filter is off for this grouping/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLButtonElement>(/Conversion goal/).disabled).toBe(true);
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes('groupBy=device'))).toBe(true),
    );
    expect(goalCalls().some((call) => call.url.includes('groupBy=device'))).toBe(false);
  });

  it('notes that pincodes are approximate', async () => {
    mockApi(user('advertiser'), (url) => (url.includes('/reports?') ? reportFor(url) : null));
    renderAt('/advertiser/reports');
    await screen.findByText('Winter Sale');
    await userEvent.click(screen.getByRole('tab', { name: 'Pincode (approximate)' }));
    expect(await screen.findByText(/Pincodes are approximate/)).toBeTruthy();
    expect(screen.getByText(/fewer than 10 impressions/)).toBeTruthy();
  });

  it('saves the current view and opens a saved one', async () => {
    const saved = {
      id: 'v1',
      name: 'Devices last month',
      query: { from: '2026-11-01', to: '2026-11-30', groupBy: 'device', page: 1, limit: 50 },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    mockApi(user('advertiser'), (url, init) => {
      if (url.endsWith('/reports/views') && init?.method === 'POST')
        return json({ ...saved, id: 'v2', name: 'My campaigns' }, 201);
      if (url.endsWith('/reports/views')) return json([saved]);
      return url.includes('/reports?') ? reportFor(url) : null;
    });
    const router = renderAt('/advertiser/reports?from=2026-12-02&to=2026-12-08');
    await screen.findByText('Winter Sale');

    await userEvent.click(screen.getByRole('button', { name: /Saved views/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Save this view…' }));
    await userEvent.type(await screen.findByLabelText('View name'), 'My campaigns');
    await userEvent.click(screen.getByRole('button', { name: 'Save view' }));
    await waitFor(() => expect(bodyOf('/reports/views').name).toBe('My campaigns'));
    expect(bodyOf('/reports/views').query).toEqual({
      from: '2026-12-02',
      to: '2026-12-08',
      groupBy: 'campaign',
    });

    await userEvent.click(screen.getByRole('button', { name: /Saved views/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Devices last month' }));
    await waitFor(() => expect(router.state.location.search).toContain('groupBy=device'));
    expect(router.state.location.search).toContain('from=2026-11-01');
  });

  it('downloads a PDF', async () => {
    mockApi(user('advertiser'), (url) => {
      if (url.includes('/reports/export'))
        return Promise.resolve(
          new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), {
            headers: { 'Content-Disposition': 'attachment; filename="report.pdf"' },
          }),
        );
      return url.includes('/reports?') ? reportFor(url) : null;
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x') }));
    renderAt('/advertiser/reports');
    await screen.findByText('Winter Sale');
    await userEvent.click(screen.getByRole('button', { name: /Export/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download PDF' }));
    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.url.includes('/reports/export') && call.url.includes('format=pdf'),
        ),
      ).toBe(true),
    );
  });

  it('emails the report: makes a schedule from the current query', async () => {
    let attempts = 0;
    mockApi(user('advertiser'), (url, init) => {
      if (url.endsWith('/reports/schedules') && init?.method === 'POST') {
        attempts++;
        return attempts === 1
          ? Promise.resolve(
              Response.json(
                {
                  success: false,
                  error: {
                    code: 'VALIDATION_ERROR',
                    message: 'Check the form',
                    details: [{ path: 'recipients.1', message: 'Invalid email' }],
                  },
                },
                { status: 400 },
              ),
            )
          : json({ id: 's1' }, 201);
      }
      return url.includes('/reports?') ? reportFor(url) : null;
    });
    renderAt('/advertiser/reports?from=2026-12-02&to=2026-12-08&groupBy=ad');
    await screen.findByText('Winter Sale');
    await userEvent.click(screen.getByRole('button', { name: /Email me this report/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText<HTMLInputElement>('Email address 1').value).toBe(
      'advertiser@example.com',
    );
    expect(within(dialog).getByLabelText<HTMLInputElement>('Name').value).toBe('Report by Ad');
    expect(within(dialog).getByText(/Other addresses must confirm by email first/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Daily' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /Add an address/ }));
    await userEvent.type(within(dialog).getByLabelText('Email address 2'), 'boss@example.com');
    expect(within(dialog).getByText(/They get reports only after they confirm/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Schedule report' }));

    // The API's field error lands on the second address.
    expect(await within(dialog).findByText('Invalid email')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Schedule report' }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(bodyOf('/reports/schedules')).toEqual({
      name: 'Report by Ad',
      query: { from: '2026-12-02', to: '2026-12-08', groupBy: 'ad' },
      frequency: 'daily',
      weekday: 1,
      format: 'pdf',
      recipients: ['advertiser@example.com', 'boss@example.com'],
    });
  });
});
