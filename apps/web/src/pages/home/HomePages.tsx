/**
 * First home pages for each role. They show what works today and what comes next; the full
 * dashboards arrive with reports (RPT, PUB-06).
 */
import type { AdminUserListItem } from '@adspherio/shared';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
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

function NextSteps({ steps }: { steps: { label: string; done?: boolean; soon?: string }[] }) {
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
  return (
    <>
      <PageHeader
        title={`Welcome, ${me.name.split(' ')[0] ?? me.name}`}
        description="Your advertiser account is active."
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Wallet balance"
          icon={Wallet}
          loading={summary.isPending}
          value={<Money paise={summary.data?.wallet?.availablePaise ?? 0} />}
        />
        <StatCard
          label="Active campaigns"
          icon={Megaphone}
          value="0"
          hint="Campaigns arrive soon"
        />
        <StatCard label="Spend today" icon={IndianRupee} value={<Money paise={0} />} />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <NextSteps
          steps={[
            { label: 'Create your account', done: true },
            { label: 'Get approved', done: true },
            { label: 'Add funds to your wallet', soon: 'Coming soon' },
            { label: 'Create your first campaign', soon: 'Coming soon' },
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
        <StatCard
          label="Websites"
          icon={MonitorSmartphone}
          value="0"
          hint="Website setup arrives soon"
        />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <NextSteps
          steps={[
            { label: 'Create your account', done: true },
            { label: 'Get approved', done: true },
            { label: 'Add and verify your website', soon: 'Coming soon' },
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
  return (
    <>
      <PageHeader
        title="Admin dashboard"
        description="Accounts waiting for you, and quick links."
      />
      <div className="grid gap-4 sm:grid-cols-2">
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
      </div>
    </>
  );
}
