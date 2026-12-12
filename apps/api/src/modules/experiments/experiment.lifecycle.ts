/**
 * Status changes of A/B tests that other modules trigger (ABT-01, plan 13 D4, D5, D11):
 * - a variant's creative changes, or a variant runs again after a pause → a new epoch
 * - a variant is rejected or removed, or the campaign completes or stops → `stopped`, and the
 *   advertiser is told
 * - applying a winner pauses the losing ads with `pausedBy: 'experiment'`
 * Kept apart from experiment.service so the ad and campaign services can call it without a cycle.
 */
import {
  AdPausedBy,
  AdStatus,
  ExperimentStatus,
  ExperimentStopReason,
  OPEN_EXPERIMENT_STATUSES,
} from '@adspherio/shared';
import { Types, trusted } from 'mongoose';

import type { RequestContext } from '@/lib/requestContext';
import { AdModel } from '@/modules/ads/ad.model';
import { audit } from '@/modules/audit/audit.service';
import { CampaignModel } from '@/modules/campaigns/campaign.model';
import { notify } from '@/modules/notifications/notification.service';
import { publishServingChanged } from '@/modules/serving/changes';

import { ExperimentModel, type Experiment } from './experiment.model';

const openStatus = () => trusted({ $in: [...OPEN_EXPERIMENT_STATUSES] });
const by = (ctx: RequestContext) => (ctx.actorId ? { by: new Types.ObjectId(ctx.actorId) } : {});
const toId = (id: Types.ObjectId | string) =>
  typeof id === 'string' ? new Types.ObjectId(id) : id;

/** Plain words for the "stopped" notification. */
function stopReasonText(reason: ExperimentStopReason, variant?: string): string {
  switch (reason) {
    case ExperimentStopReason.VariantRejected:
      return `${variant ?? 'One of its ads'} was rejected in review.`;
    case ExperimentStopReason.VariantArchived:
      return `${variant ?? 'One of its ads'} was removed.`;
    case ExperimentStopReason.CampaignCompleted:
      return 'The campaign has ended.';
    case ExperimentStopReason.CampaignStopped:
      return 'The campaign was stopped.';
    default:
      return 'It was stopped.';
  }
}

/**
 * Ends one open experiment as `stopped`. Returns false when it was no longer open. The advertiser
 * is told unless they stopped it themselves.
 */
export async function stopExperiment(
  experiment: Experiment,
  reason: ExperimentStopReason,
  ctx: RequestContext,
  now: Date,
  variantAdId?: Types.ObjectId,
): Promise<boolean> {
  const pausedFor = experiment.pausedAt ? now.getTime() - experiment.pausedAt.getTime() : 0;
  const result = await ExperimentModel.updateOne(
    { _id: experiment._id, status: experiment.status },
    {
      $set: {
        status: ExperimentStatus.Stopped,
        stopReason: reason,
        endedAt: now,
        pausedMs: (experiment.pausedMs ?? 0) + Math.max(0, pausedFor),
      },
      $unset: { pausedAt: 1, leaderAdId: 1, leaderSince: 1 },
      $push: { statusHistory: { status: ExperimentStatus.Stopped, at: now, ...by(ctx), reason } },
    },
  );
  if (result.modifiedCount !== 1) return false;
  await audit(ctx, {
    action: 'experiment.stop',
    targetType: 'experiment',
    targetId: experiment._id,
    before: { status: experiment.status },
    after: { status: ExperimentStatus.Stopped, reason },
  });
  publishServingChanged();
  if (reason !== ExperimentStopReason.Advertiser) {
    const variant = variantAdId
      ? experiment.variants.find((item) => item.adId.equals(variantAdId))
      : undefined;
    const [campaign, ad] = await Promise.all([
      CampaignModel.findById(experiment.campaignId).select('name').lean(),
      variant ? AdModel.findById(variant.adId).select('name').lean() : null,
    ]);
    await notify(experiment.advertiserId, 'experiment.stopped', {
      experimentName: experiment.name,
      campaignName: campaign?.name ?? 'your campaign',
      campaignId: experiment.campaignId.toString(),
      reason: stopReasonText(
        reason,
        variant ? `Ad ${variant.label}${ad ? ` (${ad.name})` : ''}` : undefined,
      ),
    });
  }
  return true;
}

/** D5: a variant was rejected or removed. */
export async function stopExperimentsOfAd(
  adId: Types.ObjectId | string,
  reason: typeof ExperimentStopReason.VariantRejected | typeof ExperimentStopReason.VariantArchived,
  ctx: RequestContext,
  now = new Date(),
): Promise<number> {
  const id = toId(adId);
  const open = await ExperimentModel.find({ 'variants.adId': id, status: openStatus() }).lean();
  let stopped = 0;
  for (const experiment of open)
    if (await stopExperiment(experiment, reason, ctx, now, id)) stopped += 1;
  return stopped;
}

/** D5: the campaign completed or was stopped. */
export async function stopExperimentsOfCampaign(
  campaignId: Types.ObjectId | string,
  reason:
    typeof ExperimentStopReason.CampaignCompleted | typeof ExperimentStopReason.CampaignStopped,
  ctx: RequestContext,
  now = new Date(),
): Promise<number> {
  const open = await ExperimentModel.find({
    campaignId: toId(campaignId),
    status: openStatus(),
  }).lean();
  let stopped = 0;
  for (const experiment of open)
    if (await stopExperiment(experiment, reason, ctx, now)) stopped += 1;
  return stopped;
}

/**
 * D4: a variant's creative changed, or it can run again after a pause or an admin hold. The open
 * experiments with this ad start a new epoch: old numbers stay but are no longer compared, and the
 * 24-hour leader streak starts again.
 */
export async function restartExperimentsOfAd(
  adId: Types.ObjectId | string,
  reason: 'creative_changed' | 'variant_running_again',
  ctx: RequestContext,
  now = new Date(),
): Promise<number> {
  const open = await ExperimentModel.find({ 'variants.adId': toId(adId), status: openStatus() })
    .select('_id epoch')
    .lean();
  let restarted = 0;
  for (const experiment of open) {
    const result = await ExperimentModel.updateOne(
      { _id: experiment._id, epoch: experiment.epoch, status: openStatus() },
      {
        $inc: { epoch: 1 },
        $set: { epochStartedAt: now },
        $unset: { leaderAdId: 1, leaderSince: 1 },
      },
    );
    if (result.modifiedCount !== 1) continue;
    restarted += 1;
    await audit(ctx, {
      action: 'experiment.restart',
      targetType: 'experiment',
      targetId: experiment._id,
      before: { epoch: experiment.epoch },
      after: { epoch: experiment.epoch + 1, reason, adId: toId(adId).toString() },
    });
  }
  // The token carries the epoch: the ad server must use the new one at once.
  if (restarted > 0) publishServingChanged();
  return restarted;
}

/**
 * D11: pauses the losing ads of a decided experiment (`pausedBy: 'experiment'`) and records when.
 * Only running ads are paused; one the advertiser or an admin already paused stays as it is.
 */
export async function pauseLosers(
  experiment: Experiment,
  winnerAdId: Types.ObjectId,
  ctx: RequestContext,
  now: Date,
): Promise<string[]> {
  const claimed = await ExperimentModel.updateOne(
    {
      _id: experiment._id,
      status: ExperimentStatus.WinnerFound,
      appliedAt: trusted({ $exists: false }),
    },
    { $set: { appliedAt: now } },
  );
  if (claimed.modifiedCount !== 1) return [];
  const paused: string[] = [];
  for (const variant of experiment.variants) {
    if (variant.adId.equals(winnerAdId)) continue;
    const result = await AdModel.updateOne(
      { _id: variant.adId, status: AdStatus.Approved, adminHold: trusted({ $exists: false }) },
      {
        $set: { status: AdStatus.Paused, pausedBy: AdPausedBy.Experiment },
        $push: {
          statusHistory: {
            status: AdStatus.Paused,
            at: now,
            ...by(ctx),
            reason: 'experiment_loser',
          },
        },
      },
    );
    if (result.modifiedCount !== 1) continue;
    paused.push(variant.adId.toString());
    await audit(ctx, {
      action: 'ad.pause',
      targetType: 'ad',
      targetId: variant.adId,
      before: { status: AdStatus.Approved },
      after: {
        status: AdStatus.Paused,
        pausedBy: AdPausedBy.Experiment,
        experimentId: experiment._id.toString(),
      },
    });
  }
  await audit(ctx, {
    action: 'experiment.apply',
    targetType: 'experiment',
    targetId: experiment._id,
    after: { winnerAdId: winnerAdId.toString(), pausedAdIds: paused },
  });
  return paused;
}
