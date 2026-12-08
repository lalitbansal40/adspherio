/**
 * First home pages for each role. They show what works today and what comes next; the full
 * dashboards arrive with reports (RPT, PUB-06).
 */
import type { AdminUserListItem, CampaignInfo, SiteInfo } from '@adspherio/shared';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronRight,
  Globe,
  Circle,
  Clock,
  IndianRupee,
  Megaphone,
  MonitorSmartphone,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Link } from 'react-router';

import { useCurrentUser } from '@/app/guards';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Money } from '@/components/ui/money';
import { StatCard } from '@/components/ui/stat-card';
import { PageHeader } from '@/layouts/PanelLayout';
import { apiList, apiRequest } from '@/lib/api/client';

interface Summary {
  wallet?: { availablePaise: number };
  earnings?: { pendingPaise: number; availablePaise: number };
}

function useSummary() {
  return useQuery({
    queryKey: ['me', 'summary'],
    queryFn: () => apiRequest<Summary>('/me/summary'),
  });
}

function NextSteps({
  steps,
}: {
  steps: { label: string; done?: boolean; soon?: string; to?: string }[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Next steps</CardTitle>
        <CardDescription>What to do to get going.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {steps.map((step) => (
            <li key={step.label} className="flex items-center gap-3 text-sm">
              {step.done ? (
                <CheckCircle2 className="size-5 text-success" />
              ) : (
                <Circle className="size-5 text-muted-foreground" />
              )}
              <span
                className={step.done ? 'text-muted-foreground line-through' : 'text-brand-navy'}
              >
                {step.label}
              </span>
              {step.soon ? <Badge variant="outline">{step.soon}</Badge> : null}
              {step.to && !step.done ? (
                <Link
                  to={step.to}
                  className="ml-auto flex items-center text-xs font-medium text-brand-blue hover:underline"
                >
                  Open <ChevronRight className="size-3" />
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function TwoFactorTip() {
  const me = useCurrentUser();
  if (me.twoFactorEnabled) return null;
  return (
    <Card className="border-brand-blue/30 bg-brand-light-blue">
      <CardContent className="flex flex-col items-start gap-3 pt-6 sm:flex-row sm:items-center">
        <ShieldCheck className="size-6 text-brand-blue" />
        <p className="flex-1 text-sm text-brand-navy">
          Protect your account with two-factor login. Money is involved, so we recommend it.
        </p>
        <Button asChild size="sm">
          <Link to="/settings/security">Turn it on</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export function AdvertiserHome() {
  const me = useCurrentUser();
  const summary = useSummary();
  const campaigns = useQuery({
    queryKey: ['advertiser', 'campaigns', 'home'],
    queryFn: () => apiList<CampaignInfo>('/advertiser/campaigns', { query: { limit: 100 } }),
  });
  const items = campaigns.data?.items;
  const list = Array.isArray(items) ? items : [];
  const running = list.filter((campaign) => campaign.status === 'active').length;
  const funded = (summary.data?.wallet?.availablePaise ?? 0) > 0;
  const submitted = list.some((campaign) => campaign.status !== 'draft');
  return (
    <>
      <PageHeader
        title={`Welcome, ${me.name.split(' ')[0] ?? me.name}`}
        description="Your advertiser account is active."
        actions={
          <Button asChild>
            <Link to="/advertiser/campaigns/new">New campaign</Link>
          </Button>
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Wallet balance"
          icon={Wallet}
          loading={summary.isPending}
          value={<Money paise={summary.data?.wallet?.availablePaise ?? 0} />}
        />
        <Link
          to="/advertiser/campaigns?status=active"
          className="rounded-card focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StatCard
            label="Running campaigns"
            icon={Megaphone}
            loading={campaigns.isPending}
            value={running}
            hint={`${list.length.toString()} in total`}
          />
        </Link>
        <StatCard
          label="Spend today"
          icon={IndianRupee}
          value={<Money paise={0} />}
          hint="Reports arrive soon"
        />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <NextSteps
          steps={[
            { label: 'Create your account', done: true },
            { label: 'Get approved', done: true },
            { label: 'Add funds to your wallet', done: funded, to: '/advertiser/wallet' },
            {
              label: 'Create your first campaign',
              done: submitted,
              to: list.length ? '/advertiser/campaigns' : '/advertiser/campaigns/new',
            },
          ]}
        />
        <TwoFactorTip />
      </div>
    </>
  );
}

export function PublisherHome() {
  const me = useCurrentUser();
  const summary = useSummary();
  const sites = useQuery({
    queryKey: ['publisher', 'sites'],
    queryFn: () => apiRequest<SiteInfo[]>('/publisher/sites'),
  });
  const list = sites.data ?? [];
  const approved = list.filter((site) => site.status === 'approved').length;
  return (
    <>
      <PageHeader
        title={`Welcome, ${me.name.split(' ')[0] ?? me.name}`}
        description="Your publisher account is active."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Earnings (pending)"
          icon={Clock}
          loading={summary.isPending}
          value={<Money paise={summary.data?.earnings?.pendingPaise ?? 0} />}
        />
        <StatCard
          label="Available for payout"
          icon={IndianRupee}
          loading={summary.isPending}
          value={<Money paise={summary.data?.earnings?.availablePaise ?? 0} />}
        />
        <Link
          to="/publisher/sites"
          className="rounded-card focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StatCard
            label="Websites"
            icon={Globe}
            loading={sites.isPending}
            value={list.length}
            hint={`${approved} approved`}
          />
        </Link>
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <NextSteps
          steps={[
            { label: 'Create your account', done: true },
            { label: 'Get approved', done: true },
            { label: 'Add your website', done: list.length > 0, to: '/publisher/sites' },
            {
              label: 'Prove you own it',
              done: list.some((site) => site.verification.verifiedAt),
              to: list[0] ? `/publisher/sites/${list[0].id}` : '/publisher/sites',
            },
            { label: 'Get it approved', done: approved > 0 },
            {
              label: 'Create an ad unit and add the code',
              done: list.some((site) => site.adUnitCount > 0),
              to: '/publisher/install-guide',
            },
            { label: 'Complete KYC before your first payout', soon: 'Coming soon' },
          ]}
        />
        <TwoFactorTip />
      </div>
    </>
  );
}

function usePendingCount(role: 'advertiser' | 'publisher') {
  return useQuery({
    queryKey: ['admin', 'users', role, 'pending-count'],
    queryFn: () =>
      apiList<AdminUserListItem>('/admin/users', {
        query: { role, status: 'pending_approval', limit: 1 },
      }),
    select: (result) => result.meta.total,
  });
}

export function AdminHome() {
  const advertisers = usePendingCount('advertiser');
  const publishers = usePendingCount('publisher');
  const ads = useQuery({
    queryKey: ['admin', 'ads', 'queue-count'],
    queryFn: () => apiRequest<{ count: number }>('/admin/ads/queue-count'),
    select: (result) => result.count,
  });
  const sites = useQuery({
    queryKey: ['admin', 'sites', 'pending-count'],
    queryFn: () =>
      apiList<SiteInfo>('/admin/sites', { query: { status: 'pending_approval', limit: 1 } }),
    select: (result) => result.meta.total,
  });
  return (
    <>
      <PageHeader
        title="Admin dashboard"
        description="Accounts waiting for you, and quick links."
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          to="/admin/advertisers?status=pending_approval"
          className="rounded-card focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StatCard
            label="Advertisers waiting for approval"
            icon={Megaphone}
            loading={advertisers.isPending}
            value={advertisers.data ?? 0}
            hint="Open the list"
          />
        </Link>
        <Link
          to="/admin/publishers?status=pending_approval"
          className="rounded-card focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StatCard
            label="Publishers waiting for approval"
            icon={MonitorSmartphone}
            loading={publishers.isPending}
            value={publishers.data ?? 0}
            hint="Open the list"
          />
        </Link>
        <Link
          to="/admin/sites"
          className="rounded-card focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StatCard
            label="Websites waiting for approval"
            icon={Globe}
            loading={sites.isPending}
            value={sites.data ?? 0}
            hint="Open the queue"
          />
        </Link>
        <Link to="/admin/ads" className="rounded-card focus-visible:ring-2 focus-visible:ring-ring">
          <StatCard
            label="Ads waiting for review"
            icon={ShieldCheck}
            loading={ads.isPending}
            value={ads.data ?? 0}
            hint="Open the review queue"
          />
        </Link>
      </div>
    </>
  );
}
