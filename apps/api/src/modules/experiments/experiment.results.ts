/**
 * The numbers of an experiment's current epoch (ABT-03, plan 13 D8, D9): impressions, clicks and
 * video counts from `experimentStatsDaily` (valid traffic, as far as the rollup has got), and
 * converted clicks from the raw conversion events (distinct click ids with a valid conversion of
 * the chosen goal, so an `every` goal cannot give a rate above 100%).
 */
import { EventType, ExperimentGoal, type ExperimentResultsDto } from '@adspherio/shared';
import type { Model, Types } from 'mongoose';

import { EventModel } from '@/modules/events/event.model';
import { ExperimentStatsDailyModel } from '@/modules/stats/experimentStatsDaily.model';

import type { Experiment } from './experiment.model';
import { evaluateExperiment, type Evaluation, type VariantCounts } from './experiment.stats';

const stats = ExperimentStatsDailyModel as unknown as Model<never>;
const events = EventModel as unknown as Model<never>;

type EpochSource = Pick<
  Experiment,
  '_id' | 'epoch' | 'goal' | 'conversionGoalId' | 'variants' | 'minImpressions'
>;

/** Per-variant counts of the current epoch, in label order. */
export async function epochCounts(experiment: EpochSource): Promise<VariantCounts[]> {
  const rows = await stats.aggregate<{
    _id: Types.ObjectId;
    impressions: number;
    clicks: number;
    videoStarts: number;
    videoViews: number;
  }>([
    { $match: { experimentId: experiment._id, epoch: experiment.epoch } },
    {
      $group: {
        _id: '$adId',
        impressions: { $sum: '$impressions' },
        clicks: { $sum: '$clicks' },
        videoStarts: { $sum: '$videoStarts' },
        videoViews: { $sum: '$videoViews' },
      },
    },
  ]);
  const byAd = new Map(rows.map((row) => [row._id.toString(), row]));

  const converted = new Map<string, number>();
  if (experiment.goal === ExperimentGoal.ConversionRate && experiment.conversionGoalId) {
    const conversions = await events.aggregate<{ _id: Types.ObjectId; clicks: number }>([
      {
        $match: {
          experimentId: experiment._id,
          experimentEpoch: experiment.epoch,
          type: EventType.Conversion,
          goalId: experiment.conversionGoalId,
          invalidReason: { $exists: false },
          clickId: { $exists: true },
        },
      },
      { $group: { _id: { adId: '$adId', clickId: '$clickId' } } },
      { $group: { _id: '$_id.adId', clicks: { $sum: 1 } } },
    ]);
    for (const row of conversions) converted.set(row._id.toString(), row.clicks);
  }

  return experiment.variants.map((variant) => {
    const id = variant.adId.toString();
    const row = byAd.get(id);
    return {
      label: variant.label,
      adId: id,
      impressions: row?.impressions ?? 0,
      clicks: row?.clicks ?? 0,
      videoStarts: row?.videoStarts ?? 0,
      videoViews: row?.videoViews ?? 0,
      convertedClicks: converted.get(id) ?? 0,
    };
  });
}

/** Counts and evaluates the current epoch. */
export async function evaluateEpoch(experiment: EpochSource): Promise<Evaluation> {
  return evaluateExperiment({
    goal: experiment.goal,
    minImpressions: experiment.minImpressions,
    variants: await epochCounts(experiment),
  });
}

export function toResultsDto(
  evaluation: Evaluation,
  epoch: number,
  at: Date,
): ExperimentResultsDto {
  return { epoch, at: at.toISOString(), ...evaluation };
}
