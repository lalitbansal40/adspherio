import { z } from 'zod';

/**
 * A/B test status (ABT-01, plan 13 D2). `running` and `paused` are open: a campaign has at most
 * one open experiment. The other three are final.
 */
export const ExperimentStatus = {
  Running: 'running',
  Paused: 'paused',
  WinnerFound: 'winner_found',
  NoWinner: 'no_winner',
  Stopped: 'stopped',
} as const;
export type ExperimentStatus = (typeof ExperimentStatus)[keyof typeof ExperimentStatus];
export const ExperimentStatusSchema = z.enum(ExperimentStatus);

/** What an A/B test compares (plan 13 D1, D9). */
export const ExperimentGoal = {
  /** Clicks ÷ impressions. */
  Ctr: 'ctr',
  /** Video views ÷ video starts (video campaigns only). */
  ViewRate: 'view_rate',
  /** Clicks with a conversion of the chosen goal ÷ clicks. */
  ConversionRate: 'conversion_rate',
} as const;
export type ExperimentGoal = (typeof ExperimentGoal)[keyof typeof ExperimentGoal];
export const ExperimentGoalSchema = z.enum(ExperimentGoal);

/** Why an experiment was stopped (plan 13 D5). */
export const ExperimentStopReason = {
  /** The advertiser stopped it. */
  Advertiser: 'advertiser',
  VariantRejected: 'variant_rejected',
  VariantArchived: 'variant_archived',
  CampaignCompleted: 'campaign_completed',
  CampaignStopped: 'campaign_stopped',
} as const;
export type ExperimentStopReason = (typeof ExperimentStopReason)[keyof typeof ExperimentStopReason];
export const ExperimentStopReasonSchema = z.enum(ExperimentStopReason);
