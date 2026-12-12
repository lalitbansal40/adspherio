/**
 * Hourly A/B test check (ABT-03, plan 13 D5, D9–D11, D13), job `experiments.check`:
 * 1. every variant must be servable (approved, not held); otherwise the leader streak restarts
 * 2. the current epoch is evaluated: the best rate against each other ad (z-test, Bonferroni)
 * 3. a significant leader is remembered (`leaderSince`); it wins once it has stayed the
 *    significant leader for 24 hours in a row, so a chance peak at one check never wins
 * 4. 30 days of running time (pauses not counted) without a winner → `no_winner`
 * A decision stores the numbers used, tells the advertiser and, with auto-apply, pauses the losers.
 */
import {
  AdStatus,
  EXPERIMENT_LEADER_HOURS,
  EXPERIMENT_MAX_DAYS,
  ExperimentStatus,
  experimentSentence,
} from '@adspherio/shared';
import { Types, trusted } from 'mongoose';

import { logger } from '@/lib/logger';
import { SYSTEM_CONTEXT } from '@/lib/requestContext';
import { AdModel } from '@/modules/ads/ad.model';
import { audit } from '@/modules/audit/audit.service';
import { CampaignModel } from '@/modules/campaigns/campaign.model';
import { notify } from '@/modules/notifications/notification.service';
import { publishServingChanged } from '@/modules/serving/changes';

import { pauseLosers } from './experiment.lifecycle';
import { ExperimentModel, type Experiment } from './experiment.model';
import { evaluateEpoch } from './experiment.results';
import type { Evaluation } from './experiment.stats';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Running time without pauses. */
export const runningMs = (experiment: Experiment, now: Date) =>
  now.getTime() -
  experiment.startedAt.getTime() -
  experiment.pausedMs -
  (experiment.pausedAt ? now.getTime() - experiment.pausedAt.getTime() : 0);

/** The stored form of an evaluation (D11): the numbers used, with ids as ObjectIds. */
function storedResult(
  evaluation: Evaluation,
  epoch: number,
  at: Date,
  winnerAdId: Types.ObjectId | null,
) {
  return {
    at,
    epoch,
    minimumReached: evaluation.minimumReached,
    progress: evaluation.progress,
    alpha: evaluation.alpha,
    variants: evaluation.variants.map((variant) => ({
      ...variant,
      adId: new Types.ObjectId(variant.adId),
    })),
    ...(evaluation.leaderAdId ? { leaderAdId: new Types.ObjectId(evaluation.leaderAdId) } : {}),
    comparisons: evaluation.comparisons.map((comparison) => ({
      ...comparison,
      adId: new Types.ObjectId(comparison.adId),
    })),
    leaderSignificant: evaluation.leaderSignificant,
    ...(winnerAdId ? { winnerAdId } : {}),
  };
}

async function allServable(experiment: Experiment): Promise<boolean> {
  const servable = await AdModel.countDocuments({
    _id: trusted({ $in: experiment.variants.map((variant) => variant.adId) }),
    status: AdStatus.Approved,
    adminHold: trusted({ $exists: false }),
  });
  return servable === experiment.variants.length;
}

async function declareWinner(
  experiment: Experiment,
  evaluation: Evaluation,
  now: Date,
): Promise<boolean> {
  const winnerAdId = new Types.ObjectId(evaluation.leaderAdId!);
  const result = await ExperimentModel.updateOne(
    { _id: experiment._id, status: ExperimentStatus.Running, epoch: experiment.epoch },
    {
      $set: {
        status: ExperimentStatus.WinnerFound,
        endedAt: now,
        lastCheckedAt: now,
        result: storedResult(evaluation, experiment.epoch, now, winnerAdId),
      },
      $push: {
        statusHistory: { status: ExperimentStatus.WinnerFound, at: now, reason: 'significant' },
      },
    },
  );
  if (result.modifiedCount !== 1) return false;
  await audit(SYSTEM_CONTEXT, {
    action: 'experiment.winner_found',
    targetType: 'experiment',
    targetId: experiment._id,
    before: { status: experiment.status },
    after: {
      status: ExperimentStatus.WinnerFound,
      winnerAdId: winnerAdId.toString(),
      epoch: experiment.epoch,
    },
  });
  publishServingChanged();

  const decided = { ...experiment, status: ExperimentStatus.WinnerFound } as Experiment;
  if (experiment.autoApply) await pauseLosers(decided, winnerAdId, SYSTEM_CONTEXT, now);
  // The sentence uses the closest other ad (the highest p-value), the most careful claim.
  const closest = [...evaluation.comparisons].sort((a, b) => b.pValue - a.pValue)[0]!;
  const winner = experiment.variants.find((variant) => variant.adId.equals(winnerAdId))!;
  const [campaign, ad] = await Promise.all([
    CampaignModel.findById(experiment.campaignId).select('name').lean(),
    AdModel.findById(winnerAdId).select('name').lean(),
  ]);
  await notify(experiment.advertiserId, 'experiment.winner_found', {
    experimentName: experiment.name,
    campaignName: campaign?.name ?? 'your campaign',
    campaignId: experiment.campaignId.toString(),
    winnerLabel: winner.label,
    winnerAdName: ad?.name ?? 'the winning ad',
    sentence: experimentSentence({
      goal: experiment.goal,
      leaderLabel: winner.label,
      otherLabel: closest.label,
      uplift: closest.uplift,
      confidencePercent: closest.confidencePercent,
    }),
    applied: experiment.autoApply,
  });
  return true;
}

async function declareNoWinner(
  experiment: Experiment,
  evaluation: Evaluation,
  now: Date,
): Promise<boolean> {
  const result = await ExperimentModel.updateOne(
    { _id: experiment._id, status: ExperimentStatus.Running },
    {
      $set: {
        status: ExperimentStatus.NoWinner,
        endedAt: now,
        lastCheckedAt: now,
        result: storedResult(evaluation, experiment.epoch, now, null),
      },
      $unset: { leaderAdId: 1, leaderSince: 1 },
      $push: {
        statusHistory: { status: ExperimentStatus.NoWinner, at: now, reason: 'time_limit' },
      },
    },
  );
  if (result.modifiedCount !== 1) return false;
  await audit(SYSTEM_CONTEXT, {
    action: 'experiment.no_winner',
    targetType: 'experiment',
    targetId: experiment._id,
    before: { status: experiment.status },
    after: { status: ExperimentStatus.NoWinner, epoch: experiment.epoch },
  });
  publishServingChanged();
  const campaign = await CampaignModel.findById(experiment.campaignId).select('name').lean();
  await notify(experiment.advertiserId, 'experiment.no_winner', {
    experimentName: experiment.name,
    campaignName: campaign?.name ?? 'your campaign',
    campaignId: experiment.campaignId.toString(),
    days: EXPERIMENT_MAX_DAYS,
  });
  return true;
}

export type CheckOutcome = 'winner_found' | 'no_winner' | 'leading' | 'waiting';

/** Checks one running experiment. */
export async function checkExperiment(experiment: Experiment, now: Date): Promise<CheckOutcome> {
  const servable = await allServable(experiment);
  const evaluation = await evaluateEpoch(experiment);
  if (servable && evaluation.leaderSignificant && evaluation.leaderAdId) {
    const leader = new Types.ObjectId(evaluation.leaderAdId);
    const since =
      experiment.leaderAdId?.equals(leader) && experiment.leaderSince
        ? experiment.leaderSince
        : null;
    if (since && now.getTime() - since.getTime() >= EXPERIMENT_LEADER_HOURS * HOUR_MS) {
      if (await declareWinner(experiment, evaluation, now)) return 'winner_found';
      return 'waiting';
    }
    if (!since)
      await ExperimentModel.updateOne(
        { _id: experiment._id, status: ExperimentStatus.Running, epoch: experiment.epoch },
        { $set: { leaderAdId: leader, leaderSince: now, lastCheckedAt: now } },
      );
    else await ExperimentModel.updateOne({ _id: experiment._id }, { $set: { lastCheckedAt: now } });
  } else {
    // No significant leader at this check (or a variant cannot run): the streak starts again.
    await ExperimentModel.updateOne(
      { _id: experiment._id, status: ExperimentStatus.Running },
      { $set: { lastCheckedAt: now }, $unset: { leaderAdId: 1, leaderSince: 1 } },
    );
  }
  if (runningMs(experiment, now) >= EXPERIMENT_MAX_DAYS * DAY_MS) {
    if (await declareNoWinner(experiment, evaluation, now)) return 'no_winner';
  }
  return servable && evaluation.leaderSignificant ? 'leading' : 'waiting';
}

/** One run of the hourly job over every running experiment. */
export async function checkExperiments(now = new Date()): Promise<Record<CheckOutcome, number>> {
  const counts: Record<CheckOutcome, number> = {
    winner_found: 0,
    no_winner: 0,
    leading: 0,
    waiting: 0,
  };
  const running = await ExperimentModel.find({ status: ExperimentStatus.Running })
    .sort({ startedAt: 1 })
    .lean<Experiment[]>();
  for (const experiment of running) {
    try {
      counts[await checkExperiment(experiment, now)] += 1;
    } catch (error) {
      // One broken experiment must not stop the others.
      logger.error(
        { err: error, experimentId: experiment._id.toString() },
        'experiment check failed',
      );
    }
  }
  return counts;
}
