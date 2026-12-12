/**
 * /report-email?action=confirm|unsubscribe&token=… (RPX-04): opened from a report email, works
 * signed out. Nothing happens until the button is pressed: mail scanners open links, and a
 * confirm or unsubscribe must not run on their visit.
 */
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, MailCheck, MailX, XCircle } from 'lucide-react';
import { useSearchParams } from 'react-router';

import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/feedback';
import { AuthHeading } from '@/layouts/AuthLayout';
import { ApiError, apiRequest } from '@/lib/api/client';
import { errorMessage } from '@/lib/api/errors';

type Action = 'confirm' | 'unsubscribe';

const TEXT: Record<
  Action,
  { title: string; description: string; button: string; doneTitle: string; done: string }
> = {
  confirm: {
    title: 'Get Adspherio reports by email',
    description:
      'Someone added this email address to a scheduled report on Adspherio. Confirm to start getting it. If you do not know about this, close this page and you will get nothing.',
    button: 'Confirm',
    doneTitle: 'Confirmed',
    done: 'You will get this report by email from the next send, at 8 am India time.',
  },
  unsubscribe: {
    title: 'Stop this report email',
    description:
      'You will no longer get this scheduled report from Adspherio. Other emails are not affected.',
    button: 'Unsubscribe',
    doneTitle: 'Unsubscribed',
    done: 'You will not get this report any more.',
  },
};

const isAction = (value: string | null): value is Action =>
  value === 'confirm' || value === 'unsubscribe';

export function ReportEmailLinkPage() {
  const [params] = useSearchParams();
  const action = params.get('action');
  const token = params.get('token') ?? '';
  const send = useMutation({
    mutationFn: (kind: Action) =>
      apiRequest<{ done: boolean }>(`/public/report-links/${kind}`, {
        method: 'POST',
        auth: false,
        body: { token },
      }),
    // The page shows the error itself.
    meta: { silent: true },
  });

  // 400: the API could not read the token, or the schedule is gone. Other errors (network, too
  // many tries) keep the button so the person can try again.
  const invalidLink = send.error instanceof ApiError && send.error.status === 400;
  if (!isAction(action) || token.length < 20 || invalidLink)
    return (
      <div className="space-y-5 text-center">
        <XCircle className="mx-auto size-10 text-error" />
        <AuthHeading
          title="Link not valid"
          description="This link is not valid or has expired. If you still want to change your report emails, ask the person who added you, or open Settings → Email reports in your account."
        />
      </div>
    );

  const text = TEXT[action];
  if (send.isSuccess)
    return (
      <div className="space-y-5 text-center" role="status">
        <CheckCircle2 className="mx-auto size-10 text-success" />
        <AuthHeading title={text.doneTitle} description={text.done} />
      </div>
    );

  const Icon = action === 'confirm' ? MailCheck : MailX;
  return (
    <div className="space-y-5 text-center">
      <Icon className="mx-auto size-10 text-brand-blue" />
      <AuthHeading title={text.title} description={text.description} />
      {send.isError ? <Alert tone="error">{errorMessage(send.error)}</Alert> : null}
      <Button
        className="w-full"
        variant={action === 'unsubscribe' ? 'destructive' : 'default'}
        disabled={send.isPending}
        aria-busy={send.isPending}
        onClick={() => send.mutate(action)}
      >
        {send.isPending ? 'Working…' : text.button}
      </Button>
    </div>
  );
}
