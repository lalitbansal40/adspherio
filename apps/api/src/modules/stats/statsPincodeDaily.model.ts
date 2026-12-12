import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { countField, microsField } from '@/db/fields';

/**
 * Per-pincode daily totals (RPX-01, plan 12 C11). Kept apart from `statsDaily`, where a pincode in
 * the key would multiply the rows. Only events with a known pincode are counted here; for web
 * traffic the pincode comes from the IP address, so it is approximate.
 */
const statsPincodeDailySchema = new Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true },
    adId: { type: Schema.Types.ObjectId, ref: 'Ad', required: true },
    publisherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    siteId: { type: Schema.Types.ObjectId, ref: 'Site', required: true },
    adUnitId: { type: Schema.Types.ObjectId, ref: 'AdUnit', required: true },
    pincode: { type: String, required: true, match: /^\d{6}$/ },
    impressions: countField(),
    viewableImpressions: countField(),
    clicks: countField(),
    conversions: countField(),
    spendMicros: microsField({ required: true, default: 0 }),
    publisherRevenueMicros: microsField({ required: true, default: 0 }),
  },
  {
    collection: 'statsPincodeDaily',
    versionKey: false,
    timestamps: { createdAt: false, updatedAt: true },
  },
);

statsPincodeDailySchema.index({ date: 1, adId: 1, adUnitId: 1, pincode: 1 }, { unique: true });
statsPincodeDailySchema.index({ advertiserId: 1, date: -1 });
statsPincodeDailySchema.index({ campaignId: 1, date: -1 });
statsPincodeDailySchema.index({ publisherId: 1, date: -1 });
statsPincodeDailySchema.index({ siteId: 1, date: -1 });

export type StatsPincodeDaily = InferSchemaType<typeof statsPincodeDailySchema> & {
  _id: Types.ObjectId;
};
export const StatsPincodeDailyModel = model('StatsPincodeDaily', statsPincodeDailySchema);
