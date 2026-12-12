/** Settings → Email reports (RPX-04): the user's scheduled report emails. */
import type { ReportScheduleDto } from '@adspherio/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Mail, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';

import { useCurrentUser } from '@/app/guards';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Alert, EmptyState, Skeleton } from '@/components/ui/feedback';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/menu';
import { ReportScheduleDialog } from '@/features/ReportScheduleDialog';
import { apiRequest } from '@/lib/api/client';
import { errorMessage } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format';
import {
  GROUP_LABELS,
  RECIPIENT_NOT_SENT,
  RECIPIENT_WAITING,
  REPORT_FORMAT_LABELS,
  hasUnsentConfirmation,
  recipientStatus,
  reportKeys,
  scheduleWhen,
  useReportSchedules,
} from '@/lib/reports';

const REPORTS_PATH = {
  advertiser: '/advertiser/reports',
  publisher: '/publisher/reports',
  admin: '/admin/reports',
};

function StatusBadge({ schedule }: { schedule: ReportScheduleDto }) {
  if (schedule.status === 'active') return <Badge variant="success">Active</Badge>;
  if (schedule.pausedReason === 'failures')
    return <Badge variant="error">Paused after failures</Badge>;
  return <Badge variant="outline">Paused by you</Badge>;
}

export function EmailReportsSettingsPage() {
  const me = useCurrentUser();
  const client = useQueryClient();
  const schedules = useReportSchedules();
  const [editing, setEditing] = useState<ReportScheduleDto | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleting, setDeleting] = useState<ReportScheduleDto | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: reportKeys.schedules });

  const setStatus = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'pause' | 'resume' }) =>
      apiRequest<ReportScheduleDto>(`/reports/schedules/${id}/${action}`, { method: 'POST' }),
    onSuccess: (_data, { action }) => {
      toast.success(action === 'pause' ? 'Paused. No more emails until you resume.' : 'Resumed');
      return refresh();
    },
  });

  const list = schedules.data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Email reports</CardTitle>
        <CardDescription>
          Reports sent to your inbox at 8 am India time. To add one, open Reports and choose “Email
          me this report”.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {schedules.isPending ? <Skeleton className="h-24" /> : null}
        {schedules.isSuccess && !list.length ? (
          <EmptyState
            icon={Mail}
            title="No email reports yet"
            description="Set up a daily or weekly report from the reports page."
            action={
              <Button asChild variant="outline">
                <Link to={REPORTS_PATH[me.role]}>Open reports</Link>
              </Button>
            }
          />
        ) : null}
        {list.length ? (
          <ul className="divide-y rounded-control border">
            {list.map((schedule) => (
              <li key={schedule.id} className="flex items-start gap-3 p-4 text-sm">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-brand-navy">
                    {schedule.name} <StatusBadge schedule={schedule} />
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {scheduleWhen(schedule)} · {REPORT_FORMAT_LABELS[schedule.format]} · by{' '}
                    {GROUP_LABELS[schedule.query.groupBy]} · last sent{' '}
                    {schedule.lastSentAt ? formatDateTime(schedule.lastSentAt) : 'not yet'}
                  </p>
                  <ul className="flex flex-wrap gap-1.5" aria-label="Sent to">
                    {schedule.recipients.map((recipient) => {
                      const status = recipientStatus(recipient);
                      return (
                        <li key={recipient.email} className="flex items-center gap-1 text-xs">
                          <span>{recipient.email}</span>
                          {status === 'waiting' ? (
                            <Badge variant="warning">{RECIPIENT_WAITING}</Badge>
                          ) : null}
                          {status === 'notSent' ? (
                            <Badge variant="error">{RECIPIENT_NOT_SENT}</Badge>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {hasUnsentConfirmation(schedule) ? (
                    <p className="text-xs text-muted-foreground">
                      To resend it, choose Edit and save again later.
                    </p>
                  ) : null}
                  {schedule.pausedReason === 'failures' ? (
                    <Alert tone="warning" className="mt-2">
                      Sending failed {schedule.failures} times in a row, so we paused it. Check the
                      report still opens, then resume.
                    </Alert>
                  ) : null}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${schedule.name}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={setStatus.isPending}
                      onSelect={() =>
                        setStatus.mutate({
                          id: schedule.id,
                          action: schedule.status === 'active' ? 'pause' : 'resume',
                        })
                      }
                    >
                      {schedule.status === 'active' ? 'Pause' : 'Resume'}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setEditing(schedule);
                        setEditOpen(true);
                      }}
                    >
                      Edit…
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => setDeleting(schedule)}>
                      Delete…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>

      <ReportScheduleDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        schedule={editing ?? undefined}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        description="No more emails are sent for this report. Your reports do not change."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await apiRequest(`/reports/schedules/${deleting.id}`, { method: 'DELETE' });
            await refresh();
            toast.success('Email report deleted');
          } catch (error) {
            toast.error(errorMessage(error));
            throw error;
          }
        }}
      />
    </Card>
  );
}
