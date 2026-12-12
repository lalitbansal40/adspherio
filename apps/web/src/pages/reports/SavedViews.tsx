/**
 * Saved report views (RPX-02): save the report on screen (dates, grouping, filters, sort,
 * compare), open it again later, rename or delete it. Private to the user; up to 30.
 */
import {
  MAX_REPORT_VIEWS,
  reportViewRequestSchema,
  type ReportQuery,
  type ReportViewDto,
} from '@adspherio/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Bookmark, ChevronDown, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/feedback';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  SubmitButton,
  useZodForm,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/menu';
import { apiRequest } from '@/lib/api/client';
import { applyFieldErrors, errorMessage } from '@/lib/api/errors';
import { GROUP_LABELS, reportKeys, shortDay, useReportViews } from '@/lib/reports';

const nameSchema = z.object({ name: reportViewRequestSchema.shape.name });

/** "Campaign · 2 Dec – 8 Dec". */
const viewSummary = (view: ReportViewDto) =>
  `${GROUP_LABELS[view.query.groupBy]} · ${shortDay(view.query.from)} – ${shortDay(view.query.to)}`;

export function SavedViewsMenu({
  current,
  onOpen,
}: {
  /** The report on screen, saved by "Save this view". */
  current: ReportQuery;
  onOpen: (view: ReportViewDto) => void;
}) {
  const client = useQueryClient();
  const views = useReportViews();
  const [saving, setSaving] = useState(false);
  const [managing, setManaging] = useState(false);
  const [renaming, setRenaming] = useState<ReportViewDto | null>(null);
  const [deleting, setDeleting] = useState<ReportViewDto | null>(null);
  const list = views.data ?? [];
  const refresh = () => client.invalidateQueries({ queryKey: reportKeys.views });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            <Bookmark /> Saved views <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-xs">
          <DropdownMenuItem
            disabled={list.length >= MAX_REPORT_VIEWS}
            onSelect={() => setSaving(true)}
          >
            Save this view…
          </DropdownMenuItem>
          {list.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">Open</DropdownMenuLabel>
              {list.map((view) => (
                <DropdownMenuItem key={view.id} onSelect={() => onOpen(view)}>
                  <span className="truncate">{view.name}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setManaging(true)}>
                Rename or delete…
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <ViewNameDialog
        open={saving}
        onOpenChange={setSaving}
        title="Save this view"
        description="Saves the dates, grouping, filters and sort, so you can open this report again in one click."
        submitLabel="Save view"
        onSubmit={async (name) => {
          await apiRequest<ReportViewDto>('/reports/views', {
            method: 'POST',
            body: { name, query: current },
          });
          await refresh();
          toast.success('View saved');
        }}
      />

      <Dialog open={managing} onOpenChange={setManaging}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Saved views</DialogTitle>
            <DialogDescription>
              Only you see your saved views. You can keep up to {MAX_REPORT_VIEWS}.
            </DialogDescription>
          </DialogHeader>
          {list.length ? (
            <ul className="divide-y rounded-control border">
              {list.map((view) => (
                <li key={view.id} className="flex items-center gap-2 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-brand-navy">{view.name}</p>
                    <p className="text-xs text-muted-foreground">{viewSummary(view)}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Rename ${view.name}`}
                    onClick={() => setRenaming(view)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-destructive"
                    aria-label={`Delete ${view.name}`}
                    onClick={() => setDeleting(view)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No saved views" description="Save a view from the reports page." />
          )}
        </DialogContent>
      </Dialog>

      <ViewNameDialog
        open={renaming !== null}
        onOpenChange={(open) => !open && setRenaming(null)}
        title="Rename view"
        submitLabel="Save"
        initialName={renaming?.name ?? ''}
        onSubmit={async (name) => {
          if (!renaming) return;
          await apiRequest<ReportViewDto>(`/reports/views/${renaming.id}`, {
            method: 'PUT',
            body: { name, query: renaming.query },
          });
          await refresh();
          toast.success('View renamed');
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        description="The saved view is removed. Your reports do not change."
        confirmLabel="Delete view"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await apiRequest(`/reports/views/${deleting.id}`, { method: 'DELETE' });
            await refresh();
            toast.success('View deleted');
          } catch (error) {
            toast.error(errorMessage(error));
            throw error;
          }
        }}
      />
    </>
  );
}

function ViewNameDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  initialName = '',
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  initialName?: string;
  onSubmit: (name: string) => Promise<void>;
}) {
  const form = useZodForm(nameSchema, { defaultValues: { name: initialName } });
  useEffect(() => {
    if (open) form.reset({ name: initialName });
  }, [open, initialName, form]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <Form
          form={form}
          warnOnLeave={false}
          onSubmit={async (values) => {
            try {
              await onSubmit(values.name);
              onOpenChange(false);
            } catch (error) {
              if (!applyFieldErrors(error, form.setError, ['name']))
                toast.error(errorMessage(error));
            }
          }}
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>View name</FormLabel>
                <FormControl>
                  <Input {...field} maxLength={60} autoComplete="off" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <SubmitButton>{submitLabel}</SubmitButton>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
