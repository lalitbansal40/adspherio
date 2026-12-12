/**
 * "Email me this report" (RPX-04): creates a schedule from the report on screen, or edits one
 * from Settings → Email reports. Sent at 08:00 IST; addresses other than the account email get
 * reports only after they confirm by email.
 */
import {
  MAX_SCHEDULE_RECIPIENTS,
  REPORT_SCHEDULE_FORMATS,
  REPORT_SCHEDULE_FREQUENCIES,
  emailSchema,
  type ReportQuery,
  type ReportScheduleDto,
  type ReportScheduleRequest,
} from '@adspherio/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useEffect, useId } from 'react';
import { useFieldArray, type FieldPath, type UseFormSetError } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { useCurrentUser } from '@/app/guards';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ApiError, apiRequest } from '@/lib/api/client';
import { errorMessage } from '@/lib/api/errors';
import {
  RECIPIENT_NOT_SENT,
  RECIPIENT_WAITING,
  REPORT_FORMAT_LABELS,
  WEEKDAY_LABELS,
  hasUnsentConfirmation,
  recipientStatus,
  reportKeys,
} from '@/lib/reports';

const scheduleFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(60, 'Up to 60 characters'),
    frequency: z.enum(REPORT_SCHEDULE_FREQUENCIES),
    weekday: z.string().regex(/^[1-7]$/),
    format: z.enum(REPORT_SCHEDULE_FORMATS),
    recipients: z
      .array(z.object({ email: emailSchema }))
      .min(1, 'Add at least one email address')
      .max(MAX_SCHEDULE_RECIPIENTS, `Up to ${String(MAX_SCHEDULE_RECIPIENTS)} email addresses`),
  })
  .refine(
    (values) => new Set(values.recipients.map((r) => r.email)).size === values.recipients.length,
    { path: ['recipients'], message: 'Each email address only once' },
  );
type ScheduleFormInput = z.input<typeof scheduleFormSchema>;

const FREQUENCY_LABELS = { daily: 'Daily', weekly: 'Weekly' } as const;

export interface ReportScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this schedule; when missing a new one is made from `query`. */
  schedule?: ReportScheduleDto | undefined;
  /** The report on screen (new schedules). */
  query?: ReportQuery | undefined;
  /** Suggested name for a new schedule. */
  defaultName?: string | undefined;
}

export function ReportScheduleDialog({
  open,
  onOpenChange,
  schedule,
  query,
  defaultName,
}: ReportScheduleDialogProps) {
  const me = useCurrentUser();
  const client = useQueryClient();
  const frequencyLabelId = useId();
  const formatLabelId = useId();
  const initial = (): ScheduleFormInput => ({
    name: schedule?.name ?? defaultName ?? 'My report',
    frequency: schedule?.frequency ?? 'weekly',
    weekday: String(schedule?.weekday ?? 1),
    format: schedule?.format ?? 'pdf',
    recipients: (schedule?.recipients.map((r) => r.email) ?? [me.email]).map((email) => ({
      email,
    })),
  });
  const form = useZodForm(scheduleFormSchema, { defaultValues: initial() });
  const recipients = useFieldArray({ control: form.control, name: 'recipients' });
  const frequency = form.watch('frequency');
  const typed = form.watch('recipients');
  const othersAdded = typed.some(
    (r) => r.email.trim() && r.email.trim().toLowerCase() !== me.email.toLowerCase(),
  );
  /** Saved addresses (edit), to show which still wait for confirmation. */
  const saved = new Map(
    (schedule?.recipients ?? []).map((r) => [r.email.toLowerCase(), r] as const),
  );

  // Fresh values each time the dialog opens (another schedule, or the report changed).
  useEffect(() => {
    if (open) form.reset(initial());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opened
  }, [open, schedule?.id]);

  const recipientsError =
    form.formState.errors.recipients?.root?.message ?? form.formState.errors.recipients?.message;

  const submit = async (values: z.output<typeof scheduleFormSchema>) => {
    const reportQuery = schedule?.query ?? query;
    if (!reportQuery) return;
    const body: ReportScheduleRequest = {
      name: values.name,
      query: reportQuery,
      frequency: values.frequency,
      weekday: Number(values.weekday),
      format: values.format,
      recipients: values.recipients.map((r) => r.email),
    };
    try {
      const result = schedule
        ? await apiRequest<ReportScheduleDto>(`/reports/schedules/${schedule.id}`, {
            method: 'PUT',
            body,
          })
        : await apiRequest<ReportScheduleDto>('/reports/schedules', { method: 'POST', body });
      void client.invalidateQueries({ queryKey: reportKeys.schedules });
      const others = body.recipients.some((email) => email !== me.email.toLowerCase());
      if (hasUnsentConfirmation(result)) {
        toast.warning(
          `${schedule ? 'Saved' : 'Report scheduled'}, but a confirmation email was not sent yet. Save again later from Settings → Email reports to resend it.`,
        );
      } else {
        toast.success(
          schedule
            ? 'Saved'
            : others
              ? 'Report scheduled. We emailed the other addresses to confirm first.'
              : 'Report scheduled. The first email arrives at 8 am India time.',
        );
      }
      onOpenChange(false);
    } catch (error) {
      if (!applyScheduleErrors(error, form.setError)) toast.error(errorMessage(error));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{schedule ? 'Edit email report' : 'Email me this report'}</DialogTitle>
          <DialogDescription>
            Sent at 8 am India time. Daily reports cover yesterday; weekly reports cover the 7 days
            up to yesterday. The grouping and filters stay as they are now.
          </DialogDescription>
        </DialogHeader>
        <Form form={form} onSubmit={submit} warnOnLeave={false}>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input {...field} maxLength={60} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="frequency"
              render={({ field }) => (
                <FormItem>
                  <FormLabel id={frequencyLabelId}>How often</FormLabel>
                  <FormControl>
                    <RadioGroup
                      aria-labelledby={frequencyLabelId}
                      className="flex gap-2"
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      {REPORT_SCHEDULE_FREQUENCIES.map((value) => (
                        <label
                          key={value}
                          className="flex flex-1 cursor-pointer items-center gap-2 rounded-control border px-3 py-2 text-sm"
                        >
                          <RadioGroupItem value={value} />
                          {FREQUENCY_LABELS[value]}
                        </label>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="weekday"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Day</FormLabel>
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={frequency !== 'weekly'}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {Object.entries(WEEKDAY_LABELS).map(([value, label]) => (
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
          </div>
          <FormField
            control={form.control}
            name="format"
            render={({ field }) => (
              <FormItem>
                <FormLabel id={formatLabelId}>File</FormLabel>
                <FormControl>
                  <RadioGroup
                    aria-labelledby={formatLabelId}
                    className="grid grid-cols-3 gap-2"
                    value={field.value}
                    onValueChange={field.onChange}
                  >
                    {REPORT_SCHEDULE_FORMATS.map((value) => (
                      <label
                        key={value}
                        className="flex cursor-pointer items-center gap-2 rounded-control border px-3 py-2 text-sm"
                      >
                        <RadioGroupItem value={value} />
                        {REPORT_FORMAT_LABELS[value]}
                      </label>
                    ))}
                  </RadioGroup>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Send to</legend>
            {recipients.fields.map((item, index) => (
              <FormField
                key={item.id}
                control={form.control}
                name={`recipients.${index}.email`}
                render={({ field }) => {
                  const status = recipientStatus(saved.get(field.value.trim().toLowerCase()));
                  return (
                    <FormItem>
                      <div className="flex gap-2">
                        <FormLabel className="sr-only">Email address {index + 1}</FormLabel>
                        <FormControl>
                          <Input {...field} type="email" autoComplete="email" />
                        </FormControl>
                        {recipients.fields.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove email address ${String(index + 1)}`}
                            onClick={() => recipients.remove(index)}
                          >
                            <X />
                          </Button>
                        ) : null}
                      </div>
                      {status === 'waiting' ? (
                        <FormDescription>{RECIPIENT_WAITING}</FormDescription>
                      ) : null}
                      {status === 'notSent' ? (
                        <FormDescription>
                          {RECIPIENT_NOT_SENT}. Save again later to resend.
                        </FormDescription>
                      ) : null}
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            ))}
            {recipientsError ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {recipientsError}
              </p>
            ) : null}
            {recipients.fields.length < MAX_SCHEDULE_RECIPIENTS ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => recipients.append({ email: '' })}
              >
                <Plus /> Add an address
              </Button>
            ) : null}
            <p className="min-h-8 text-xs text-muted-foreground">
              {othersAdded
                ? 'We email the other addresses a link to confirm. They get reports only after they confirm.'
                : `Up to ${String(MAX_SCHEDULE_RECIPIENTS)} addresses. Other addresses must confirm by email first.`}
            </p>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <SubmitButton>{schedule ? 'Save' : 'Schedule report'}</SubmitButton>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** API field errors back onto the form; `recipients.2` lands on the third address. */
function applyScheduleErrors(
  error: unknown,
  setError: UseFormSetError<ScheduleFormInput>,
): boolean {
  if (!(error instanceof ApiError) || !error.details.length) return false;
  let applied = false;
  for (const detail of error.details) {
    const item = /^recipients\.(\d+)/.exec(detail.path);
    if (item) {
      setError(`recipients.${Number(item[1])}.email`, { type: 'server', message: detail.message });
      applied = true;
    } else if (detail.path === 'recipients') {
      setError('recipients', { type: 'server', message: detail.message });
      applied = true;
    } else if (['name', 'frequency', 'weekday', 'format'].includes(detail.path)) {
      setError(detail.path as FieldPath<ScheduleFormInput>, {
        type: 'server',
        message: detail.message,
      });
      applied = true;
    }
  }
  return applied;
}
