import { z } from 'zod';

/** What a conversion goal measures (CNV-01). */
export const ConversionGoalType = {
  Purchase: 'purchase',
  Signup: 'signup',
  Lead: 'lead',
  Other: 'other',
} as const;
export type ConversionGoalType = (typeof ConversionGoalType)[keyof typeof ConversionGoalType];
export const ConversionGoalTypeSchema = z.enum(ConversionGoalType);

/** `every`: each call counts (purchases). `one_per_click`: one per ad click (sign-ups, leads). */
export const ConversionCounting = {
  Every: 'every',
  OnePerClick: 'one_per_click',
} as const;
export type ConversionCounting = (typeof ConversionCounting)[keyof typeof ConversionCounting];
export const ConversionCountingSchema = z.enum(ConversionCounting);

export const ConversionGoalStatus = {
  Active: 'active',
  Archived: 'archived',
} as const;
export type ConversionGoalStatus = (typeof ConversionGoalStatus)[keyof typeof ConversionGoalStatus];
export const ConversionGoalStatusSchema = z.enum(ConversionGoalStatus);

/** How a conversion reached the ad server (CNV-02). */
export const ConversionSource = {
  Script: 'script',
  Pixel: 'pixel',
  Postback: 'postback',
} as const;
export type ConversionSource = (typeof ConversionSource)[keyof typeof ConversionSource];
export const ConversionSourceSchema = z.enum(ConversionSource);

/** What happened to one conversion call, shown in "Test my setup" (CNV-04). */
export const ConversionHitResult = {
  Counted: 'counted',
  Duplicate: 'duplicate',
  /** No click id: the visitor did not come from an Adspherio ad (or the id was lost). */
  NoClick: 'no_click',
  /** The click id is unknown, or the click is not this advertiser's. */
  UnknownClick: 'unknown_click',
  OutsideWindow: 'outside_window',
  /** The click was invalid traffic, so it gets no conversions. */
  InvalidClick: 'invalid_click',
  GoalArchived: 'goal_archived',
  /** The browser sent too many conversions for one click and goal (script and pixel only). */
  ClickLimit: 'click_limit',
} as const;
export type ConversionHitResult = (typeof ConversionHitResult)[keyof typeof ConversionHitResult];
export const ConversionHitResultSchema = z.enum(ConversionHitResult);

/** The landing-page query parameter that carries the click id (CNV-02). */
export const CLICK_ID_PARAM = 'adsp_cid';
