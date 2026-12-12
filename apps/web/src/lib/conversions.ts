/**
 * Conversion tracking in the web app (CNV-04): query keys, hooks, labels and the install code
 * shown to advertisers. The API is /api/v1/advertiser/conversions.
 */
import {
  CLICK_ID_PARAM,
  type CampaignInfo,
  type ConversionCounting,
  type ConversionGoalDto,
  type ConversionGoalType,
  type ConversionHitDto,
  type ConversionHitResult,
  type ConversionInstallDto,
  type ConversionSource,
} from '@adspherio/shared';
import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '@/lib/api/client';

/** "Test my setup" refreshes this often while it is open. */
export const HITS_REFRESH_MS = 10_000;

export const conversionKeys = {
  all: ['advertiser', 'conversions'] as const,
  goals: ['advertiser', 'conversions', 'goals'] as const,
  hits: (goalId: string | undefined) =>
    ['advertiser', 'conversions', 'hits', goalId ?? 'all'] as const,
  secret: ['advertiser', 'conversions', 'postback-secret'] as const,
  install: ['advertiser', 'conversions', 'install'] as const,
};

/** All goals, active and archived (active first). */
export function useConversionGoals(enabled = true) {
  return useQuery({
    queryKey: conversionKeys.goals,
    queryFn: () => apiRequest<ConversionGoalDto[]>('/advertiser/conversions/goals'),
    enabled,
  });
}

/** Where the install code points: conv.js and the ad server, from the API's settings. */
export function useConversionInstall() {
  return useQuery({
    queryKey: conversionKeys.install,
    queryFn: () => apiRequest<ConversionInstallDto>('/advertiser/conversions/install'),
    staleTime: Infinity,
  });
}

/** The last 20 conversion calls, refreshed every 10 seconds while mounted. */
export function useConversionHits(goalId: string | undefined) {
  return useQuery({
    queryKey: conversionKeys.hits(goalId),
    queryFn: () =>
      apiRequest<ConversionHitDto[]>('/advertiser/conversions/hits', { query: { goalId } }),
    refetchInterval: HITS_REFRESH_MS,
  });
}

export const GOAL_TYPE_LABELS: Record<ConversionGoalType, string> = {
  purchase: 'Purchase',
  signup: 'Sign-up',
  lead: 'Lead',
  other: 'Other',
};

export const COUNTING_LABELS: Record<ConversionCounting, { short: string; long: string }> = {
  every: { short: 'Every time', long: 'Count every conversion (best for purchases)' },
  one_per_click: {
    short: 'Once per click',
    long: 'Count one conversion per ad click (best for sign-ups and leads)',
  },
};

export const SOURCE_LABELS: Record<ConversionSource, string> = {
  script: 'Script',
  pixel: 'Pixel',
  postback: 'Server postback',
};

/** What happened to a conversion call, in plain words. */
export const HIT_RESULT_LABELS: Record<
  ConversionHitResult,
  { label: string; hint: string; tone: 'success' | 'warning' | 'error' | 'outline' }
> = {
  counted: { label: 'Counted', hint: 'Linked to an ad click and counted.', tone: 'success' },
  duplicate: {
    label: 'Duplicate',
    hint: 'Already counted: same order id, or this goal counts once per click.',
    tone: 'outline',
  },
  no_click: {
    label: 'No click id',
    hint: 'The visitor did not come from an Adspherio ad, or the click id was lost.',
    tone: 'warning',
  },
  unknown_click: {
    label: 'Unknown click',
    hint: 'We do not know this click id, or it belongs to another account.',
    tone: 'error',
  },
  outside_window: {
    label: 'Outside the click window',
    hint: 'The conversion came too long after the ad click.',
    tone: 'warning',
  },
  invalid_click: {
    label: 'Invalid click',
    hint: 'The click was flagged as invalid traffic, so it gets no conversions.',
    tone: 'error',
  },
  goal_archived: {
    label: 'Goal archived',
    hint: 'Restore the goal to count conversions again.',
    tone: 'outline',
  },
  click_limit: {
    label: 'Too many for one click',
    hint: 'This ad click already has the most conversions the website code can send for this goal. To count more, use a server postback.',
    tone: 'warning',
  },
};

const quote = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** Script install: once per page, then the convert call on the "thank you" page. */
export function scriptSnippets(goalKey: string, scriptUrl: string) {
  return {
    everyPage: [
      `<script async src="${scriptUrl}"></script>`,
      '<script>window.adsp=window.adsp||function(){(adsp.q=adsp.q||[]).push(arguments)}</script>',
    ].join('\n'),
    thankYou: `<script>adsp('convert', { goal: ${quote(goalKey)}, value: 999, orderId: 'ORDER_ID' })</script>`,
  };
}

/** No-JavaScript pixel. `c` is the click id the site kept from the landing URL. */
export function pixelSnippet(goalKey: string, origin: string): string {
  return `<img src="${origin}/ad/v1/conv.gif?g=${encodeURIComponent(goalKey)}&c=CLICK_ID&v=999&o=ORDER_ID" width="1" height="1" alt="">`;
}

export const postbackUrl = (origin: string) => `${origin}/ad/v1/conv/postback`;

/** A small Node.js example of a signed server postback. */
export function postbackExample(goalKey: string, origin: string): string {
  return [
    "import { createHmac } from 'node:crypto';",
    '',
    '// Keep the secret on your server only (for example in an environment variable).',
    'const secret = process.env.ADSPHERIO_POSTBACK_SECRET;',
    '',
    `// clickId: the ${CLICK_ID_PARAM} value your site saved when the visitor arrived from the ad.`,
    'const body = JSON.stringify({',
    `  goal: ${quote(goalKey)},`,
    '  clickId,',
    '  value: 999, // optional, in rupees',
    "  orderId: 'ORDER_ID', // optional, drops duplicates",
    '});',
    'const timestamp = Math.floor(Date.now() / 1000).toString();',
    "const signature = 'sha256=' + createHmac('sha256', secret)",
    "  .update(timestamp + '.' + body)",
    "  .digest('hex');",
    '',
    `const res = await fetch(${quote(postbackUrl(origin))}, {`,
    "  method: 'POST',",
    '  headers: {',
    "    'Content-Type': 'application/json',",
    "    'X-Adspherio-Timestamp': timestamp,",
    "    'X-Adspherio-Signature': signature,",
    '  },',
    '  body,',
    '});',
    '// 202 = queued. 401 = wrong signature or a clock more than 5 minutes off.',
  ].join('\n');
}

/** The campaign's conversion goals; an older API may not send the field yet. */
export const goalIdsOf = (campaign: Pick<CampaignInfo, 'conversionGoalIds'>): string[] =>
  campaign.conversionGoalIds ?? [];

/** Active goals, plus archived goals the campaign still has (so their names show). */
export function goalOptions(goals: readonly ConversionGoalDto[], selected: readonly string[]) {
  return goals
    .filter((goal) => goal.status === 'active' || selected.includes(goal.id))
    .map((goal) => ({
      value: goal.id,
      label: goal.status === 'active' ? goal.name : `${goal.name} (archived)`,
    }));
}
