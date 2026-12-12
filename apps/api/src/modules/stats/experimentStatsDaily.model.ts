import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { countField } from '@/db/fields';

/**
 * A/B test numbers per IST day × experiment × epoch × ad × site (ABT-03, plan 13 D8), filled by
 * the rollup from events that carry an experiment, valid traffic only. The site is part of the key
 * so a reversal can rebuild one site's rows. Converted clicks are counted from the raw conversion
 * events instead (one trial per click). Kept forever.
 */
const experimentStatsDailySchema = new Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    experimentId: { type: Schema.Types.ObjectId, ref: 'Experiment', required: true },
    epoch: { type: Number, required: true, min: 1 },
    adId: { type: Schema.Types.ObjectId, ref: 'Ad', required: true },
    siteId: { type: Schema.Types.ObjectId, ref: 'Site', required: true },
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true },
    impressions: countField(),
    viewableImpressions: countField(),
    clicks: countField(),
    videoStarts: countField(),
    /** `video_view` events: the same "view" as CPV billing and the ad server's view rate. */
    videoViews: countField(),
    videoCompletes: countField(),
  },
  {
    collection: 'experimentStatsDaily',
    versionKey: false,
    timestamps: { createdAt: false, updatedAt: true },
  },
);

experimentStatsDailySchema.index(
  { date: 1, experimentId: 1, epoch: 1, adId: 1, siteId: 1 },
  { unique: true },
);
experimentStatsDailySchema.index({ experimentId: 1, epoch: 1 });
experimentStatsDailySchema.index({ siteId: 1, date: 1 });

export type ExperimentStatsDaily = InferSchemaType<typeof experimentStatsDailySchema> & {
  _id: Types.ObjectId;
};
export const ExperimentStatsDailyModel = model('ExperimentStatsDaily', experimentStatsDailySchema);
