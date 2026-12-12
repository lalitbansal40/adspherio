/**
 * Conversion goals, the hit log and the postback secret (CNV-01, CNV-04; plan 12 C8). Advertisers
 * only see and change their own.
 */
import { randomBytes } from 'node:crypto';

import {
  ConversionGoalStatus,
  MAX_ACTIVE_CONVERSION_GOALS,
  type ConversionGoalDto,
  type ConversionGoalRequest,
  type ConversionHitDto,
  type PostbackSecretDto,
  type PostbackSecretStatusDto,
} from '@adspherio/shared';
import { Types, trusted } from 'mongoose';

import { encryptField } from '@/lib/crypto';
import { conflict, notFound } from '@/lib/errors';
import type { RequestContext } from '@/lib/requestContext';
import { AdvertiserProfileModel } from '@/modules/accounts/advertiserProfile.model';
import { audit } from '@/modules/audit/audit.service';
import { CampaignModel } from '@/modules/campaigns/campaign.model';

import { ConversionGoalModel, type ConversionGoal } from './conversionGoal.model';
import { ConversionHitModel } from './conversionHit.model';

const oid = (id: string | Types.ObjectId) => new Types.ObjectId(id);
const newGoalKey = () => randomBytes(15).toString('base64url');

export function toGoalDto(goal: ConversionGoal): ConversionGoalDto {
  return {
    id: goal._id.toString(),
    name: goal.name,
    type: goal.type,
    counting: goal.counting,
    defaultValuePaise: goal.defaultValuePaise ?? null,
    status: goal.status,
    key: goal.key,
    createdAt: (goal as unknown as { createdAt: Date }).createdAt.toISOString(),
    lastHitAt: goal.lastHitAt?.toISOString() ?? null,
  };
}

async function ownGoal(advertiserId: string, goalId: string): Promise<ConversionGoal> {
  const goal = await ConversionGoalModel.findOne({
    _id: oid(goalId),
    advertiserId: oid(advertiserId),
  }).lean();
  if (!goal) throw notFound('Goal not found');
  return goal;
}

async function assertRoomForActive(advertiserId: string): Promise<void> {
  const active = await ConversionGoalModel.countDocuments({
    advertiserId: oid(advertiserId),
    status: ConversionGoalStatus.Active,
  });
  if (active >= MAX_ACTIVE_CONVERSION_GOALS)
    throw conflict(
      `You can have up to ${MAX_ACTIVE_CONVERSION_GOALS.toString()} active goals. Archive one first.`,
    );
}

export async function listGoals(
  advertiserId: string,
  status?: ConversionGoalStatus,
): Promise<ConversionGoalDto[]> {
  const goals = await ConversionGoalModel.find({
    advertiserId: oid(advertiserId),
    ...(status ? { status } : {}),
  })
    .sort({ status: 1, createdAt: -1 })
    .lean();
  return goals.map(toGoalDto);
}

export async function createGoal(
  advertiserId: string,
  input: ConversionGoalRequest,
  ctx: RequestContext,
): Promise<ConversionGoalDto> {
  await assertRoomForActive(advertiserId);
  const goal = await ConversionGoalModel.create({
    advertiserId: oid(advertiserId),
    name: input.name,
    type: input.type,
    counting: input.counting,
    ...(input.defaultValuePaise !== null ? { defaultValuePaise: input.defaultValuePaise } : {}),
    key: newGoalKey(),
  });
  await audit(ctx, {
    action: 'conversion_goal.create',
    targetType: 'conversion_goal',
    targetId: goal._id,
    after: { name: input.name, type: input.type, counting: input.counting },
  });
  return toGoalDto(goal.toObject());
}

export async function updateGoal(
  advertiserId: string,
  goalId: string,
  input: ConversionGoalRequest,
  ctx: RequestContext,
): Promise<ConversionGoalDto> {
  const before = await ownGoal(advertiserId, goalId);
  const set = {
    name: input.name,
    type: input.type,
    counting: input.counting,
    ...(input.defaultValuePaise !== null ? { defaultValuePaise: input.defaultValuePaise } : {}),
  };
  const goal = await ConversionGoalModel.findOneAndUpdate(
    { _id: before._id },
    {
      $set: set,
      ...(input.defaultValuePaise === null ? { $unset: { defaultValuePaise: 1 } } : {}),
    },
    { returnDocument: 'after' },
  ).lean();
  await audit(ctx, {
    action: 'conversion_goal.update',
    targetType: 'conversion_goal',
    targetId: before._id,
    before: { name: before.name, type: before.type, counting: before.counting },
    after: { name: input.name, type: input.type, counting: input.counting },
  });
  return toGoalDto(goal!);
}

export async function setGoalStatus(
  advertiserId: string,
  goalId: string,
  status: ConversionGoalStatus,
  ctx: RequestContext,
): Promise<ConversionGoalDto> {
  const before = await ownGoal(advertiserId, goalId);
  if (before.status === status) return toGoalDto(before);
  if (status === ConversionGoalStatus.Active) await assertRoomForActive(advertiserId);
  const goal = await ConversionGoalModel.findOneAndUpdate(
    { _id: before._id },
    { $set: { status } },
    { returnDocument: 'after' },
  ).lean();
  await audit(ctx, {
    action:
      status === ConversionGoalStatus.Active
        ? 'conversion_goal.restore'
        : 'conversion_goal.archive',
    targetType: 'conversion_goal',
    targetId: before._id,
  });
  return toGoalDto(goal!);
}

/** The last 20 conversion calls, newest first ("Test my setup"). */
export async function listHits(advertiserId: string, goalId?: string): Promise<ConversionHitDto[]> {
  const hits = await ConversionHitModel.find({
    advertiserId: oid(advertiserId),
    ...(goalId ? { goalId: oid(goalId) } : {}),
  })
    .sort({ at: -1 })
    .limit(20)
    .lean();
  const goalIds = [...new Set(hits.map((hit) => hit.goalId.toString()))];
  const campaignIds = [
    ...new Set(hits.flatMap((hit) => (hit.campaignId ? [hit.campaignId.toString()] : []))),
  ];
  const [goals, campaigns] = await Promise.all([
    ConversionGoalModel.find({ _id: trusted({ $in: goalIds.map(oid) }) })
      .select('name')
      .lean(),
    CampaignModel.find({ _id: trusted({ $in: campaignIds.map(oid) }) })
      .select('name')
      .lean(),
  ]);
  const goalNames = new Map(goals.map((goal) => [goal._id.toString(), goal.name]));
  const campaignNames = new Map(
    campaigns.map((campaign) => [campaign._id.toString(), campaign.name]),
  );
  return hits.map((hit) => ({
    id: hit._id.toString(),
    at: hit.at.toISOString(),
    source: hit.source,
    result: hit.result,
    goalId: hit.goalId.toString(),
    goalName: goalNames.get(hit.goalId.toString()) ?? 'Deleted goal',
    clickIdEnd: hit.clickIdEnd ?? null,
    valuePaise: hit.valuePaise ?? null,
    ...(hit.valueCapped ? { valueCapped: true } : {}),
    campaignName: hit.campaignId ? (campaignNames.get(hit.campaignId.toString()) ?? null) : null,
  }));
}

export async function postbackSecretStatus(advertiserId: string): Promise<PostbackSecretStatusDto> {
  const profile = await AdvertiserProfileModel.findOne({ userId: oid(advertiserId) })
    .select('conversionPostbackSecret conversionPostbackSecretAt')
    .lean();
  return {
    exists: Boolean(profile?.conversionPostbackSecret),
    createdAt: profile?.conversionPostbackSecretAt?.toISOString() ?? null,
  };
}

/** Makes a new postback secret (the old one stops working at once). Shown only in this answer. */
export async function rotatePostbackSecret(
  advertiserId: string,
  ctx: RequestContext,
): Promise<PostbackSecretDto> {
  const secret = `adsp_pb_${randomBytes(24).toString('base64url')}`;
  const now = new Date();
  const updated = await AdvertiserProfileModel.updateOne(
    { userId: oid(advertiserId) },
    { $set: { conversionPostbackSecret: encryptField(secret), conversionPostbackSecretAt: now } },
  );
  if (updated.matchedCount === 0) throw conflict('Complete your business profile first');
  await audit(ctx, {
    action: 'conversion_postback_secret.rotate',
    targetType: 'user',
    targetId: oid(advertiserId),
  });
  return { secret, createdAt: now.toISOString() };
}
