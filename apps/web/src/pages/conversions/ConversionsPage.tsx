import {
  CLICK_ID_PARAM,
  MAX_ACTIVE_CONVERSION_GOALS,
  conversionGoalRequestSchema,
  type ConversionCounting,
  type ConversionGoalDto,
  type ConversionGoalType,
  type ConversionHitDto,
  type PostbackSecretDto,
  type PostbackSecretStatusDto,
} from '@adspherio/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Target } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CodeBlock } from '@/components/ui/code-block';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DataTable, type Column } from '@/components/ui/data-table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, EmptyState, Skeleton } from '@/components/ui/feedback';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  SubmitButton,
  useZodForm,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { RupeeInput } from '@/components/ui/rupee-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StatusBadge } from '@/components/ui/status-badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader } from '@/layouts/PanelLayout';
import { apiRequest } from '@/lib/api/client';
import { applyFieldErrors, errorMessage } from '@/lib/api/errors';
import { rupees } from '@/lib/campaigns';
import {
  COUNTING_LABELS,
  GOAL_TYPE_LABELS,
  HITS_REFRESH_MS,
  HIT_RESULT_LABELS,
  SOURCE_LABELS,
  conversionKeys,
  pixelSnippet,
  postbackExample,
  postbackUrl,
  scriptSnippets,
  useConversionInstall,
  useConversionGoals,
  useConversionHits,
} from '@/lib/conversions';
import { formatDateTime } from '@/lib/format';

type PageTab = 'goals' | 'install' | 'test';

/** CNV-04: conversion goals, the install code and "Test my setup". */
export function ConversionsPage() {
  const goals = useConversionGoals();
  const [tab, setTab] = useState<PageTab>('goals');
  const [installGoalId, setInstallGoalId] = useState<string | undefined>();
  const [editing, setEditing] = useState<ConversionGoalDto | 'new' | null>(null);
  const active = (goals.data ?? []).filter((goal) => goal.status === 'active');
  const full = active.length >= MAX_ACTIVE_CONVERSION_GOALS;
  const showInstall = (goal: ConversionGoalDto) => {
    setInstallGoalId(goal.id);
    setTab('install');
  };
  return (
    <>
      <PageHeader
        title="Conversions"
        description="Count what people do on your website after clicking your ads, such as purchases and sign-ups."
        actions={
          <Button onClick={() => setEditing('new')} disabled={full}>
            <Plus /> New goal
          </Button>
        }
      />
      <Tabs value={tab} onValueChange={(next) => setTab(next as PageTab)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="goals">Goals</TabsTrigger>
          <TabsTrigger value="install">Install code</TabsTrigger>
          <TabsTrigger value="test">Test my setup</TabsTrigger>
        </TabsList>
        <TabsContent value="goals" className="space-y-4">
          {full ? (
            <Alert tone="info">
              You have {MAX_ACTIVE_CONVERSION_GOALS} active goals, the most allowed. Archive one to
              add another.
            </Alert>
          ) : null}
          <GoalsList
            goals={goals.data}
            loading={goals.isPending}
            onNew={() => setEditing('new')}
            onEdit={setEditing}
            onInstall={showInstall}
          />
        </TabsContent>
        <TabsContent value="install" className="space-y-4">
          <InstallCode
            goals={active}
            loading={goals.isPending}
            goalId={installGoalId}
            onGoalChange={setInstallGoalId}
            onNew={() => setEditing('new')}
          />
        </TabsContent>
        <TabsContent value="test">
          <TestSetup goals={goals.data ?? []} />
        </TabsContent>
      </Tabs>
      <GoalFormDialog
        goal={editing === 'new' ? undefined : (editing ?? undefined)}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        onCreated={showInstall}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------------------------

function GoalsList({
  goals,
  loading,
  onNew,
  onEdit,
  onInstall,
}: {
  goals: ConversionGoalDto[] | undefined;
  loading: boolean;
  onNew: () => void;
  onEdit: (goal: ConversionGoalDto) => void;
  onInstall: (goal: ConversionGoalDto) => void;
}) {
  const client = useQueryClient();
  const [show, setShow] = useState<'active' | 'archived'>('active');
  const [archiving, setArchiving] = useState<ConversionGoalDto | null>(null);
  const rows = goals?.filter((goal) => goal.status === show);
  const archivedCount = goals?.filter((goal) => goal.status === 'archived').length ?? 0;

  async function setStatus(goal: ConversionGoalDto, action: 'archive' | 'restore') {
    try {
      await apiRequest(`/advertiser/conversions/goals/${goal.id}/${action}`, { method: 'POST' });
      await client.invalidateQueries({ queryKey: conversionKeys.goals });
      toast.success(action === 'archive' ? `${goal.name} archived` : `${goal.name} restored`);
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  const columns: Column<ConversionGoalDto>[] = [
    {
      key: 'name',
      header: 'Goal',
      cell: (row) => (
        <div>
          <p className="font-medium text-brand-navy">{row.name}</p>
          <p className="text-xs text-muted-foreground">{GOAL_TYPE_LABELS[row.type]}</p>
        </div>
      ),
    },
    { key: 'counting', header: 'Counts', cell: (row) => COUNTING_LABELS[row.counting].short },
    {
      key: 'value',
      header: 'Default value',
      align: 'right',
      cell: (row) => (row.defaultValuePaise === null ? '—' : rupees(row.defaultValuePaise)),
    },
    {
      key: 'lastHit',
      header: 'Last call',
      cell: (row) => (row.lastHitAt ? formatDateTime(row.lastHitAt) : 'Not yet'),
    },
    { key: 'status', header: 'Status', cell: (row) => <StatusBadge status={row.status} /> },
  ];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>Goals</CardTitle>
        <div className="flex gap-1" role="group" aria-label="Show goals">
          <Button
            size="sm"
            variant={show === 'active' ? 'secondary' : 'ghost'}
            aria-pressed={show === 'active'}
            onClick={() => setShow('active')}
          >
            Active
          </Button>
          <Button
            size="sm"
            variant={show === 'archived' ? 'secondary' : 'ghost'}
            aria-pressed={show === 'archived'}
            onClick={() => setShow('archived')}
          >
            Archived ({archivedCount})
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={loading}
          rowActions={[
            { label: 'Edit', onSelect: onEdit },
            {
              label: 'Install code',
              onSelect: onInstall,
              hidden: (row) => row.status !== 'active',
            },
            {
              label: 'Archive',
              destructive: true,
              onSelect: setArchiving,
              hidden: (row) => row.status !== 'active',
            },
            {
              label: 'Restore',
              onSelect: (row) => void setStatus(row, 'restore').catch(() => undefined),
              hidden: (row) => row.status !== 'archived',
            },
          ]}
          empty={
            show === 'active'
              ? {
                  title: 'No goals yet',
                  description:
                    'Make one goal for each thing you want to count, such as a purchase or a sign-up.',
                  action: (
                    <Button onClick={onNew}>
                      <Plus /> New goal
                    </Button>
                  ),
                }
              : { title: 'No archived goals' }
          }
        />
      </CardContent>
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={`Archive ${archiving?.name ?? ''}?`}
        description="New conversions for this goal stop counting. Past conversions stay in your reports. You can restore it later."
        confirmLabel="Archive"
        destructive
        onConfirm={async () => {
          if (archiving) await setStatus(archiving, 'archive');
        }}
      />
    </Card>
  );
}

const DEFAULT_COUNTING: Record<ConversionGoalType, ConversionCounting> = {
  purchase: 'every',
  signup: 'one_per_click',
  lead: 'one_per_click',
  other: 'every',
};

function GoalFormDialog({
  goal,
  open,
  onOpenChange,
  onCreated,
}: {
  goal: ConversionGoalDto | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (goal: ConversionGoalDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{goal ? 'Edit goal' : 'New goal'}</DialogTitle>
          <DialogDescription>
            A goal is one thing you want to count, such as a purchase. You get its code after
            saving.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <GoalForm goal={goal} onClose={() => onOpenChange(false)} onCreated={onCreated} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function GoalForm({
  goal,
  onClose,
  onCreated,
}: {
  goal: ConversionGoalDto | undefined;
  onClose: () => void;
  onCreated: (goal: ConversionGoalDto) => void;
}) {
  const client = useQueryClient();
  const form = useZodForm(conversionGoalRequestSchema, {
    defaultValues: goal
      ? {
          name: goal.name,
          type: goal.type,
          counting: goal.counting,
          defaultValuePaise: goal.defaultValuePaise,
        }
      : { name: '', type: 'purchase', counting: 'every', defaultValuePaise: null },
  });
  return (
    <Form
      form={form}
      warnOnLeave={false}
      onSubmit={async (values) => {
        try {
          const saved = await apiRequest<ConversionGoalDto>(
            goal ? `/advertiser/conversions/goals/${goal.id}` : '/advertiser/conversions/goals',
            { method: goal ? 'PUT' : 'POST', body: values },
          );
          await client.invalidateQueries({ queryKey: conversionKeys.goals });
          toast.success(goal ? 'Goal saved' : 'Goal created. Add the code to your website.');
          onClose();
          if (!goal) onCreated(saved);
        } catch (error) {
          if (
            !applyFieldErrors(error, form.setError, [
              'name',
              'type',
              'counting',
              'defaultValuePaise',
            ])
          )
            toast.error(errorMessage(error));
        }
      }}
    >
      <FormField
        control={form.control}
        name="name"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Name</FormLabel>
            <FormControl>
              <Input {...field} maxLength={80} placeholder="For example: Order placed" />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="type"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Type</FormLabel>
            <Select
              value={field.value}
              onValueChange={(value: ConversionGoalType) => {
                field.onChange(value);
                if (!goal && !form.getFieldState('counting').isDirty)
                  form.setValue('counting', DEFAULT_COUNTING[value]);
              }}
            >
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {Object.entries(GOAL_TYPE_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="counting"
        render={({ field }) => (
          <FormItem>
            <Label id="goal-counting-label">How to count</Label>
            <RadioGroup
              aria-labelledby="goal-counting-label"
              value={field.value}
              onValueChange={(value) => field.onChange(value)}
              className="grid gap-2"
            >
              {(['every', 'one_per_click'] as const).map((value) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-2 rounded-control border px-3 py-2 text-sm"
                >
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span>
                    <span className="font-medium">{COUNTING_LABELS[value].short}</span>
                    <span className="block text-xs text-muted-foreground">
                      {COUNTING_LABELS[value].long}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="defaultValuePaise"
        render={({ field }) => (
          <FormItem>
            <FormLabel optional>Default value</FormLabel>
            <FormControl>
              <RupeeInput
                value={field.value ?? null}
                onChange={field.onChange}
                onBlur={field.onBlur}
                className="max-w-48"
              />
            </FormControl>
            <FormDescription>
              Used when your code sends no value. Leave it empty for no value.
            </FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <SubmitButton>{goal ? 'Save' : 'Create goal'}</SubmitButton>
      </DialogFooter>
    </Form>
  );
}

// ---------------------------------------------------------------------------------------------
// Install code
// ---------------------------------------------------------------------------------------------

function ClickIdHelp({ days }: { days: number }) {
  return (
    <Alert tone="info" title="How a conversion is linked to the ad click">
      When someone clicks your ad, we add <code className="font-mono">{CLICK_ID_PARAM}</code> to
      your landing page link. The script keeps it in a cookie on your own website for 30 days. A
      conversion counts only within {days} {days === 1 ? 'day' : 'days'} after the click. Keep
      &quot;Add click id to my link&quot; on in your ads.
    </Alert>
  );
}

function InstallCode({
  goals,
  loading,
  goalId,
  onGoalChange,
  onNew,
}: {
  goals: ConversionGoalDto[];
  loading: boolean;
  goalId: string | undefined;
  onGoalChange: (goalId: string) => void;
  onNew: () => void;
}) {
  const goal = goals.find((item) => item.id === goalId) ?? goals[0];
  const install = useConversionInstall();
  if (loading || install.isPending) return <Skeleton className="h-64 w-full" />;
  if (install.isError)
    return (
      <Alert tone="error" title="Could not load the install code">
        Please reload the page.
      </Alert>
    );
  const { scriptUrl, adServerOrigin, clickWindowDays } = install.data;
  if (!goal)
    return (
      <Card>
        <CardContent className="pt-6">
          <EmptyState
            icon={Target}
            title="Make a goal first"
            description="Each goal has its own code."
            action={
              <Button onClick={onNew}>
                <Plus /> New goal
              </Button>
            }
          />
        </CardContent>
      </Card>
    );
  const script = scriptSnippets(goal.key, scriptUrl);
  return (
    <>
      <ClickIdHelp days={clickWindowDays} />
      <Card>
        <CardHeader>
          <CardTitle>Install code</CardTitle>
          <CardDescription>Pick one way. The script is the easiest.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="install-goal">Goal</Label>
            <Select value={goal.id} onValueChange={onGoalChange}>
              <SelectTrigger id="install-goal">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {goals.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Tabs defaultValue="script">
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="script">Script</TabsTrigger>
              <TabsTrigger value="pixel">Pixel (no JavaScript)</TabsTrigger>
              <TabsTrigger value="postback">Server postback</TabsTrigger>
            </TabsList>
            <TabsContent value="script" className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-brand-navy">
                  1. On every page, inside &lt;head&gt;
                </p>
                <CodeBlock label="Conversion script" code={script.everyPage} />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-brand-navy">
                  2. On the page people see after converting (for example &quot;Thank you&quot;)
                </p>
                <CodeBlock label={`Goal: ${goal.name}`} code={script.thankYou} />
              </div>
              <p className="text-sm text-muted-foreground">
                <code className="font-mono">value</code> (in rupees) and{' '}
                <code className="font-mono">orderId</code> are optional. Without a value we use the
                goal&apos;s default value. The order id stops the same order counting twice.
              </p>
            </TabsContent>
            <TabsContent value="pixel" className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Use this only if you cannot add scripts. Your website must keep the{' '}
                <code className="font-mono">{CLICK_ID_PARAM}</code> value from the landing page link
                and put it in place of <code className="font-mono">CLICK_ID</code>. Without it we
                cannot link the conversion to a click.
              </p>
              <CodeBlock
                label={`Pixel: ${goal.name}`}
                code={pixelSnippet(goal.key, adServerOrigin)}
              />
              <p className="text-sm text-muted-foreground">
                <code className="font-mono">v</code> is the value in rupees and{' '}
                <code className="font-mono">o</code> the order id. Both are optional.
              </p>
            </TabsContent>
            <TabsContent value="postback" className="space-y-4">
              <PostbackHelp goal={goal} origin={adServerOrigin} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </>
  );
}

function PostbackHelp({ goal, origin }: { goal: ConversionGoalDto; origin: string }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Send the conversion from your server. Your website must keep the{' '}
        <code className="font-mono">{CLICK_ID_PARAM}</code> value from the landing page link and
        pass it to your server.
      </p>
      <CodeBlock label="POST to" code={postbackUrl(origin)} />
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[200px_1fr]">
        <dt className="font-mono text-xs text-brand-navy">X-Adspherio-Timestamp</dt>
        <dd className="text-muted-foreground">
          The time now in Unix seconds. It must be within 5 minutes of our clock.
        </dd>
        <dt className="font-mono text-xs text-brand-navy">X-Adspherio-Signature</dt>
        <dd className="text-muted-foreground">
          <code className="font-mono">sha256=</code> followed by the HMAC-SHA256 (hex) of{' '}
          <code className="font-mono">timestamp.body</code>, made with your postback secret.
        </dd>
        <dt className="font-mono text-xs text-brand-navy">Body (JSON)</dt>
        <dd className="text-muted-foreground">
          <code className="font-mono">goal</code>, <code className="font-mono">clickId</code>, and
          optional <code className="font-mono">value</code> (rupees) and{' '}
          <code className="font-mono">orderId</code>.
        </dd>
      </dl>
      <CodeBlock label="Node.js example" code={postbackExample(goal.key, origin)} />
      <PostbackSecret />
    </>
  );
}

function PostbackSecret() {
  const client = useQueryClient();
  const status = useQuery({
    queryKey: conversionKeys.secret,
    queryFn: () => apiRequest<PostbackSecretStatusDto>('/advertiser/conversions/postback-secret'),
  });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // Kept only in this component: never cached, gone when the dialog closes.
  const [shown, setShown] = useState<PostbackSecretDto | null>(null);
  const exists = status.data?.exists === true;

  async function rotate() {
    setBusy(true);
    try {
      const created = await apiRequest<PostbackSecretDto>(
        '/advertiser/conversions/postback-secret',
        { method: 'POST' },
      );
      client.setQueryData<PostbackSecretStatusDto>(conversionKeys.secret, {
        exists: true,
        createdAt: created.createdAt,
      });
      setShown(created);
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-control border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-h-10 space-y-0.5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-brand-navy">
            <KeyRound className="size-4" /> Postback secret
          </h3>
          <p className="text-sm text-muted-foreground">
            {status.isPending
              ? 'Checking…'
              : exists
                ? `Made ${formatDateTime(status.data?.createdAt)}. We cannot show it again.`
                : 'No secret yet. Make one to sign your postbacks.'}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={status.isPending || busy}
          onClick={() => {
            if (exists) setConfirming(true);
            else void rotate().catch(() => undefined);
          }}
        >
          {exists ? 'Rotate secret' : 'Create secret'}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Make a new secret?"
        description="The old secret stops working at once. Postbacks signed with it are refused until you update your server."
        confirmLabel="Make new secret"
        destructive
        onConfirm={rotate}
      />
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Your postback secret</DialogTitle>
            <DialogDescription>Copy it now and keep it on your server only.</DialogDescription>
          </DialogHeader>
          <Alert tone="warning" title="You will not see this again">
            We show the secret only once. If you lose it, make a new one.
          </Alert>
          {shown ? <CodeBlock label="Postback secret" code={shown.secret} /> : null}
          <DialogFooter>
            <Button onClick={() => setShown(null)}>I have copied it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Test my setup
// ---------------------------------------------------------------------------------------------

const ALL = 'all';

function TestSetup({ goals }: { goals: ConversionGoalDto[] }) {
  const [goalId, setGoalId] = useState(ALL);
  const hits = useConversionHits(goalId === ALL ? undefined : goalId);
  const columns: Column<ConversionHitDto>[] = [
    { key: 'at', header: 'Time (IST)', cell: (row) => formatDateTime(row.at) },
    { key: 'goal', header: 'Goal', cell: (row) => row.goalName },
    {
      key: 'result',
      header: 'Result',
      cell: (row) => {
        const result = HIT_RESULT_LABELS[row.result];
        return (
          <div className="space-y-1">
            <Badge variant={result.tone}>{result.label}</Badge>
            <p className="max-w-xs text-xs text-muted-foreground">{result.hint}</p>
          </div>
        );
      },
    },
    { key: 'source', header: 'Sent by', cell: (row) => SOURCE_LABELS[row.source] },
    {
      key: 'click',
      header: 'Click id',
      cell: (row) =>
        row.clickIdEnd ? <span className="font-mono text-xs">…{row.clickIdEnd}</span> : '—',
    },
    {
      key: 'value',
      header: 'Value',
      align: 'right',
      cell: (row) =>
        row.valuePaise === null ? (
          '—'
        ) : (
          <div className="space-y-0.5">
            <p>{rupees(row.valuePaise)}</p>
            {row.valueCapped ? (
              <p className="text-xs text-muted-foreground">Capped at the maximum</p>
            ) : null}
          </div>
        ),
    },
    { key: 'campaign', header: 'Campaign', cell: (row) => row.campaignName ?? '—' },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Test my setup</CardTitle>
        <CardDescription>
          Click one of your ads, then convert on your website. The call shows here within a minute.
          Without an ad click it shows as &quot;No click id&quot;, which still means the code works.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-full max-w-xs space-y-1.5">
            <Label htmlFor="hits-goal">Goal</Label>
            <Select value={goalId} onValueChange={setGoalId}>
              <SelectTrigger id="hits-goal">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All goals</SelectItem>
                {goals.map((goal) => (
                  <SelectItem key={goal.id} value={goal.id}>
                    {goal.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">
            The last 20 calls. Refreshes every {String(HITS_REFRESH_MS / 1_000)} seconds.
          </p>
        </div>
        <DataTable
          columns={columns}
          rows={hits.data}
          rowKey={(row) => row.id}
          loading={hits.isPending}
          empty={{
            title: 'No calls yet',
            description: 'Add the code to your website, then make a test conversion.',
          }}
        />
      </CardContent>
    </Card>
  );
}
