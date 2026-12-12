/**
 * A/B test statistics (ABT-03, plan 13 D9, D10, D13). Pure functions, no I/O:
 * - the normal distribution (complementary error function, Numerical Recipes `erfcc`, fractional
 *   error below 1.2 × 10⁻⁷ everywhere)
 * - the two-sided two-proportion z-test with a pooled standard error
 * - the Bonferroni correction (0.05 ÷ number of comparisons)
 * - `evaluateExperiment`: rates, the leader, its comparisons and whether it beats every other ad
 */
import {
  EXPERIMENT_MAX_CONFIDENCE_PERCENT,
  EXPERIMENT_MIN_CLICKS_FOR_CONVERSION_RATE,
  EXPERIMENT_SIGNIFICANCE,
  ExperimentGoal,
  type ExperimentVariantLabel,
} from '@adspherio/shared';

/** Complementary error function, erfc(x) = 1 − erf(x). */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/** Standard normal cumulative distribution, P(Z ≤ z). */
export function normalCdf(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

/** Two-sided p-value of a z score, P(|Z| ≥ |z|). */
export function twoSidedPValue(z: number): number {
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2));
}

export interface Proportion {
  successes: number;
  trials: number;
}

/**
 * Two-proportion z-test of a against b (pooled standard error). Positive z: a has the higher
 * rate. With no trials on either side, or no variance at all, there is no evidence: z 0, p 1.
 */
export function twoProportionZTest(a: Proportion, b: Proportion): { z: number; pValue: number } {
  if (a.trials <= 0 || b.trials <= 0) return { z: 0, pValue: 1 };
  const rateA = a.successes / a.trials;
  const rateB = b.successes / b.trials;
  const pooled = (a.successes + b.successes) / (a.trials + b.trials);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials));
  if (!Number.isFinite(se) || se === 0) return { z: 0, pValue: 1 };
  const z = (rateA - rateB) / se;
  return { z, pValue: twoSidedPValue(z) };
}

/** Bonferroni: the significance level for each of `comparisons` tests. */
export function bonferroniAlpha(alpha: number, comparisons: number): number {
  return alpha / Math.max(1, comparisons);
}

/** (1 − p) × 100, one decimal, at most 99.9 (D13). */
export function confidencePercent(pValue: number): number {
  const percent = Math.round((1 - pValue) * 1_000) / 10;
  return Math.min(EXPERIMENT_MAX_CONFIDENCE_PERCENT, Math.max(0, percent));
}

/** (rate − base) ÷ base; null when the base is 0 or missing. */
export function uplift(rate: number | null, base: number | null): number | null {
  if (rate === null || base === null || base === 0) return null;
  return (rate - base) / base;
}

/** Raw numbers of one variant in the current epoch. */
export interface VariantCounts {
  label: ExperimentVariantLabel;
  adId: string;
  impressions: number;
  clicks: number;
  videoStarts: number;
  videoViews: number;
  /** Distinct clicks with a valid conversion of the chosen goal. */
  convertedClicks: number;
}

export interface VariantEvaluation {
  label: ExperimentVariantLabel;
  adId: string;
  impressions: number;
  trials: number;
  successes: number;
  rate: number | null;
  upliftVsA: number | null;
}

export interface ComparisonEvaluation {
  label: ExperimentVariantLabel;
  adId: string;
  z: number;
  pValue: number;
  uplift: number | null;
  confidencePercent: number | null;
  significant: boolean;
}

export interface Evaluation {
  minimumReached: boolean;
  progress: number;
  alpha: number;
  variants: VariantEvaluation[];
  leaderAdId: string | null;
  comparisons: ComparisonEvaluation[];
  leaderSignificant: boolean;
}

/** Trials and successes of the goal (D9). Successes never exceed trials. */
export function trialsOf(goal: ExperimentGoal, counts: VariantCounts): Proportion {
  const pair =
    goal === ExperimentGoal.Ctr
      ? { trials: counts.impressions, successes: counts.clicks }
      : goal === ExperimentGoal.ViewRate
        ? { trials: counts.videoStarts, successes: counts.videoViews }
        : { trials: counts.clicks, successes: counts.convertedClicks };
  return { trials: pair.trials, successes: Math.min(pair.successes, pair.trials) };
}

/**
 * Evaluates one epoch (D9, D10, D13). Variants come in label order (A first). The leader is the
 * single best rate (a tie means no leader); it is compared with every other variant and is
 * significant only when every comparison has p below 0.05 ÷ (variants − 1).
 */
export function evaluateExperiment(input: {
  goal: ExperimentGoal;
  minImpressions: number;
  variants: VariantCounts[];
}): Evaluation {
  const { goal, minImpressions } = input;
  const alpha = bonferroniAlpha(EXPERIMENT_SIGNIFICANCE, input.variants.length - 1);
  const needsClicks = goal === ExperimentGoal.ConversionRate;
  const progressOf = (counts: VariantCounts) => {
    const impressions = Math.min(1, counts.impressions / minImpressions);
    return needsClicks
      ? Math.min(impressions, counts.clicks / EXPERIMENT_MIN_CLICKS_FOR_CONVERSION_RATE, 1)
      : impressions;
  };
  const progress = input.variants.length ? Math.min(...input.variants.map(progressOf)) : 0;
  const minimumReached = input.variants.length >= 2 && progress >= 1;

  const pairs = input.variants.map((counts) => trialsOf(goal, counts));
  const rates = pairs.map((pair) => (pair.trials > 0 ? pair.successes / pair.trials : null));
  const rateA = rates[0] ?? null;
  const variants: VariantEvaluation[] = input.variants.map((counts, index) => ({
    label: counts.label,
    adId: counts.adId,
    impressions: counts.impressions,
    trials: pairs[index]!.trials,
    successes: pairs[index]!.successes,
    rate: rates[index] ?? null,
    upliftVsA: index === 0 ? null : uplift(rates[index] ?? null, rateA),
  }));

  // The single best rate; a tie at the top means there is no leader.
  let leader = -1;
  let tie = false;
  rates.forEach((rate, index) => {
    if (rate === null) return;
    const best = leader >= 0 ? rates[leader]! : null;
    if (best === null || rate > best) {
      leader = index;
      tie = false;
    } else if (rate === best) tie = true;
  });
  if (leader < 0 || tie)
    return {
      minimumReached,
      progress,
      alpha,
      variants,
      leaderAdId: null,
      comparisons: [],
      leaderSignificant: false,
    };

  const comparisons: ComparisonEvaluation[] = [];
  input.variants.forEach((counts, index) => {
    if (index === leader) return;
    const test = twoProportionZTest(pairs[leader]!, pairs[index]!);
    comparisons.push({
      label: counts.label,
      adId: counts.adId,
      z: test.z,
      pValue: test.pValue,
      uplift: uplift(rates[leader] ?? null, rates[index] ?? null),
      confidencePercent: minimumReached ? confidencePercent(test.pValue) : null,
      significant: test.z > 0 && test.pValue < alpha,
    });
  });
  return {
    minimumReached,
    progress,
    alpha,
    variants,
    leaderAdId: input.variants[leader]!.adId,
    comparisons,
    leaderSignificant:
      minimumReached && comparisons.length > 0 && comparisons.every((item) => item.significant),
  };
}
