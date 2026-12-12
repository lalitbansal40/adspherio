/** A/B test statistics (ABT-03, plan 13 D9, D10, D13): pure functions, known numbers. */
import { experimentSentence } from '@adspherio/shared';
import { describe, expect, it } from 'vitest';

import {
  bonferroniAlpha,
  confidencePercent,
  erfc,
  evaluateExperiment,
  normalCdf,
  twoProportionZTest,
  twoSidedPValue,
  uplift,
  type VariantCounts,
} from '@/modules/experiments/experiment.stats';
import { variantFor, variantIndex } from '@/modules/serving/split';

const counts = (
  label: 'A' | 'B' | 'C',
  impressions: number,
  clicks: number,
  extra: Partial<VariantCounts> = {},
): VariantCounts => ({
  label,
  adId: `ad${label}`,
  impressions,
  clicks,
  videoStarts: 0,
  videoViews: 0,
  convertedClicks: 0,
  ...extra,
});

describe('normal distribution', () => {
  it('matches the standard table', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 6);
    expect(normalCdf(-1.959964)).toBeCloseTo(0.025, 6);
    expect(normalCdf(2.575829)).toBeCloseTo(0.995, 6);
    expect(normalCdf(-6)).toBeGreaterThan(0);
    expect(normalCdf(-6)).toBeLessThan(1e-8);
    expect(erfc(0)).toBeCloseTo(1, 7);
    expect(erfc(-1) + erfc(1)).toBeCloseTo(2, 7);
  });

  it('gives two-sided p-values', () => {
    expect(twoSidedPValue(1.959964)).toBeCloseTo(0.05, 5);
    expect(twoSidedPValue(-1.959964)).toBeCloseTo(0.05, 5);
    expect(twoSidedPValue(0)).toBeCloseTo(1, 6);
  });
});

describe('two-proportion z-test', () => {
  it('matches a worked example (pooled standard error)', () => {
    // 2.0% against 1.5% CTR on 10,000 impressions each.
    const test = twoProportionZTest(
      { successes: 200, trials: 10_000 },
      { successes: 150, trials: 10_000 },
    );
    expect(test.z).toBeCloseTo(2.69631, 4);
    expect(test.pValue).toBeCloseTo(0.0070113, 5);
    // Swapped: the same p, the opposite sign.
    const swapped = twoProportionZTest(
      { successes: 150, trials: 10_000 },
      { successes: 200, trials: 10_000 },
    );
    expect(swapped.z).toBeCloseTo(-2.69631, 4);
    expect(swapped.pValue).toBeCloseTo(test.pValue, 10);
  });

  it('has no evidence without trials or without variance', () => {
    expect(twoProportionZTest({ successes: 0, trials: 0 }, { successes: 5, trials: 10 })).toEqual({
      z: 0,
      pValue: 1,
    });
    expect(
      twoProportionZTest({ successes: 0, trials: 100 }, { successes: 0, trials: 100 }),
    ).toEqual({ z: 0, pValue: 1 });
  });

  it('Bonferroni divides the level by the number of comparisons', () => {
    expect(bonferroniAlpha(0.05, 1)).toBe(0.05);
    expect(bonferroniAlpha(0.05, 2)).toBe(0.025);
    expect(bonferroniAlpha(0.05, 0)).toBe(0.05);
  });

  it('shows confidence as (1 − p) × 100, capped at 99.9%, and uplift as a ratio', () => {
    expect(confidencePercent(0.03)).toBe(97);
    expect(confidencePercent(0.0123)).toBe(98.8);
    expect(confidencePercent(1e-9)).toBe(99.9);
    expect(confidencePercent(1)).toBe(0);
    expect(uplift(0.0246, 0.02)).toBeCloseTo(0.23, 10);
    expect(uplift(0.02, 0)).toBeNull();
    expect(uplift(null, 0.02)).toBeNull();
  });
});

describe('evaluating an experiment (D9, D10, D13)', () => {
  it('picks a clear winner once every variant has the minimum sample', () => {
    const result = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 1_000,
      variants: [counts('A', 10_000, 150), counts('B', 10_000, 200)],
    });
    expect(result).toMatchObject({
      minimumReached: true,
      progress: 1,
      alpha: 0.05,
      leaderAdId: 'adB',
      leaderSignificant: true,
    });
    expect(result.variants[0]).toMatchObject({ trials: 10_000, successes: 150, rate: 0.015 });
    expect(result.variants[1]?.upliftVsA).toBeCloseTo(1 / 3, 10);
    expect(result.comparisons).toHaveLength(1);
    expect(result.comparisons[0]).toMatchObject({ label: 'A', adId: 'adA', significant: true });
    expect(result.comparisons[0]?.z).toBeCloseTo(2.69631, 4);
    expect(result.comparisons[0]?.confidencePercent).toBe(99.3);
  });

  it('picks none when the difference is noise', () => {
    const result = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 1_000,
      variants: [counts('A', 5_000, 48), counts('B', 5_000, 52)],
    });
    expect(result.leaderAdId).toBe('adB');
    expect(result.leaderSignificant).toBe(false);
    expect(result.comparisons[0]?.pValue).toBeCloseTo(0.68767, 4);
    expect(result.comparisons[0]?.confidencePercent).toBe(31.2);
  });

  it('shows no confidence and no winner before the minimum sample', () => {
    const result = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 20_000,
      variants: [counts('A', 10_000, 150), counts('B', 5_000, 200)],
    });
    expect(result.minimumReached).toBe(false);
    expect(result.progress).toBe(0.25);
    expect(result.leaderSignificant).toBe(false);
    expect(result.comparisons[0]?.confidencePercent).toBeNull();
  });

  it('three variants: the leader must beat both at 0.05 ÷ 2 (Bonferroni)', () => {
    // 2.4% against 1.8%: p ≈ 0.036, enough for two variants but not for three.
    const two = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 1_000,
      variants: [counts('A', 5_000, 120), counts('B', 5_000, 90)],
    });
    expect(two.leaderSignificant).toBe(true);
    const three = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 1_000,
      variants: [counts('A', 5_000, 120), counts('B', 5_000, 90), counts('C', 5_000, 90)],
    });
    expect(three.alpha).toBe(0.025);
    expect(three.leaderAdId).toBe('adA');
    expect(three.comparisons.map((item) => item.label)).toEqual(['B', 'C']);
    expect(three.comparisons[0]?.pValue).toBeCloseTo(0.03641, 4);
    expect(three.leaderSignificant).toBe(false);
    // 2.56% against 1.8%: p ≈ 0.009, below 0.025 for both.
    const clear = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 1_000,
      variants: [counts('A', 5_000, 128), counts('B', 5_000, 90), counts('C', 5_000, 90)],
    });
    expect(clear.leaderSignificant).toBe(true);
    // Beating one other variant is not enough.
    const half = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 1_000,
      variants: [counts('A', 2_000, 100), counts('B', 2_000, 130), counts('C', 2_000, 128)],
    });
    expect(half.leaderAdId).toBe('adB');
    expect(half.comparisons.find((item) => item.label === 'C')?.significant).toBe(false);
    expect(half.leaderSignificant).toBe(false);
  });

  it('a tie at the top has no leader', () => {
    const result = evaluateExperiment({
      goal: 'ctr',
      minImpressions: 500,
      variants: [counts('A', 1_000, 10), counts('B', 1_000, 10), counts('C', 1_000, 1)],
    });
    expect(result.leaderAdId).toBeNull();
    expect(result.leaderSignificant).toBe(false);
  });

  it('view rate is views ÷ starts; conversion rate is converted clicks ÷ clicks', () => {
    const view = evaluateExperiment({
      goal: 'view_rate',
      minImpressions: 1_000,
      variants: [
        counts('A', 2_000, 0, { videoStarts: 1_500, videoViews: 450 }),
        counts('B', 2_000, 0, { videoStarts: 1_500, videoViews: 600 }),
      ],
    });
    expect(view.variants.map((item) => item.rate)).toEqual([0.3, 0.4]);
    expect(view.leaderSignificant).toBe(true);

    const conversion = (clicks: number) =>
      evaluateExperiment({
        goal: 'conversion_rate',
        minImpressions: 1_000,
        variants: [
          counts('A', 50_000, clicks, { convertedClicks: Math.round(clicks * 0.02) }),
          counts('B', 50_000, clicks, { convertedClicks: Math.round(clicks * 0.3) }),
        ],
      });
    // Under 100 clicks per variant: not enough, however big the difference.
    expect(conversion(99).minimumReached).toBe(false);
    expect(conversion(99).leaderSignificant).toBe(false);
    expect(conversion(100).minimumReached).toBe(true);
    expect(conversion(100).leaderSignificant).toBe(true);
    // Never above 100%, even when conversions arrive before their clicks are rolled up.
    const capped = evaluateExperiment({
      goal: 'conversion_rate',
      minImpressions: 500,
      variants: [counts('A', 1_000, 5, { convertedClicks: 9 }), counts('B', 1_000, 5)],
    });
    expect(capped.variants[0]?.rate).toBe(1);
  });

  it('writes the plain sentence (D12)', () => {
    expect(
      experimentSentence({
        goal: 'ctr',
        leaderLabel: 'B',
        otherLabel: 'A',
        uplift: 0.2312,
        confidencePercent: 97,
      }),
    ).toBe('Ad B gets 23% more clicks than Ad A. We are 97% sure this is not chance.');
    expect(
      experimentSentence({
        goal: 'conversion_rate',
        leaderLabel: 'A',
        otherLabel: 'C',
        uplift: null,
        confidencePercent: 99.9,
      }),
    ).toBe('Ad A gets more conversions than Ad C. We are 99.9% sure this is not chance.');
  });
});

describe('the even split (D6)', () => {
  it('is stable per person and epoch, and even across people', () => {
    const experiment = { id: '65b000000000000000000001', epoch: 1, adIds: ['a', 'b', 'c'] };
    const seen = new Map<string, number>();
    for (let i = 0; i < 30_000; i += 1) {
      const ad = variantFor(experiment, `person-${i.toString()}`)!;
      seen.set(ad, (seen.get(ad) ?? 0) + 1);
    }
    for (const id of experiment.adIds)
      expect(Math.abs((seen.get(id) ?? 0) / 30_000 - 1 / 3)).toBeLessThan(0.02);
    expect(variantFor(experiment, 'same')).toBe(variantFor(experiment, 'same'));
    // A new epoch shuffles people again.
    const moved = Array.from({ length: 200 }, (_, i) => `p${i.toString()}`).filter(
      (person) =>
        variantIndex(experiment.id, 1, person, 3) !== variantIndex(experiment.id, 2, person, 3),
    );
    expect(moved.length).toBeGreaterThan(50);
    expect(variantFor({ ...experiment, adIds: [] }, 'x')).toBeNull();
    expect(variantIndex(experiment.id, 1, 'x', 1)).toBe(0);
  });
});
