import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { countField, microsField } from '@/db/fields';

/**
 * Conversions per goal per IST day (plan 12 C9), filled by the rollup from `conversion` events.
 * The main rollups hold the totals; this one lets reports filter and split by goal. Kept forever.
 */
const conversionDailySchema = new Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true },
    adId: { type: Schema.Types.ObjectId, ref: 'Ad', required: true },
    /** Site of the ad click, so a reversal can rebuild one site's rows. */
    siteId: { type: Schema.Types.ObjectId, ref: 'Site', required: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'ConversionGoal', required: true },
    conversions: countField(),
    conversionValueMicros: microsField({ required: true, default: 0 }),
  },
  {
    collection: 'conversionDaily',
    versionKey: false,
    timestamps: { createdAt: false, updatedAt: true },
  },
);

conversionDailySchema.index({ date: 1, adId: 1, siteId: 1, goalId: 1 }, { unique: true });
conversionDailySchema.index({ advertiserId: 1, date: -1 });
conversionDailySchema.index({ campaignId: 1, date: -1 });
conversionDailySchema.index({ goalId: 1, date: -1 });

export type ConversionDaily = InferSchemaType<typeof conversionDailySchema> & {
  _id: Types.ObjectId;
};
export const ConversionDailyModel = model('ConversionDaily', conversionDailySchema);
