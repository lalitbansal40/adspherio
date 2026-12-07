import {
  AdFormat,
  CampaignStatus,
  DeliveryPacing,
  DeviceType,
  GeoLevel,
  OperatingSystem,
  PlacementType,
  PricingModel,
} from '@adspherio/shared';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { geoPointSchema, paiseField, statusChangeSchema } from '@/db/fields';

/**
 * One location rule (GEO-03). Country / state / city / pincode rules point at the geo master
 * data by `code`; radius rules have a centre and 1–50 km.
 */
const geoRuleSchema = new Schema(
  {
    level: { type: String, enum: Object.values(GeoLevel), required: true },
    /** Country ISO code, state code, city id or pincode. Empty for radius rules. */
    code: { type: String, maxlength: 40 },
    /** Label shown in the chips, for example "Pune, Maharashtra". */
    label: { type: String, maxlength: 200 },
    center: { type: geoPointSchema },
    radiusKm: { type: Number, min: 1, max: 50 },
  },
  { _id: false },
);

/** Weekly delivery window (TGT-03), in IST. Days: 0 = Sunday … 6 = Saturday. */
const dayPartSchema = new Schema(
  {
    days: { type: [Number], required: true },
    startMinute: { type: Number, required: true, min: 0, max: 1_439 },
    endMinute: { type: Number, required: true, min: 1, max: 1_440 },
  },
  { _id: false },
);

/**
 * Advertiser campaign (CMP-01, CMP-02). Budgets and the bid are in paise. The bid is per pricing
 * unit: per 1,000 impressions (CPM), per click (CPC) or per view (CPV). `spentPaise` is a cache;
 * the truth is the ledger and the stats rollups.
 */
const campaignSchema = new Schema(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    format: { type: String, enum: Object.values(AdFormat), required: true },
    pricingModel: { type: String, enum: Object.values(PricingModel), required: true },
    bidPaise: paiseField({ required: true, min: 1 }),
    totalBudgetPaise: paiseField({ required: true, min: 1 }),
    dailyBudgetPaise: paiseField({ required: true, min: 1 }),
    spentPaise: paiseField({ required: true, default: 0 }),
    pacing: {
      type: String,
      enum: Object.values(DeliveryPacing),
      required: true,
      default: DeliveryPacing.Even,
    },
    schedule: {
      type: new Schema(
        {
          startAt: { type: Date, required: true },
          /** Empty = runs until the budget ends or it is stopped. */
          endAt: { type: Date },
          dayParts: { type: [dayPartSchema], default: [] },
        },
        { _id: false },
      ),
      required: true,
    },
    placement: {
      type: new Schema(
        {
          type: { type: String, enum: Object.values(PlacementType), required: true },
          categorySlugs: { type: [String], default: [] },
          siteIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Site' }], default: [] },
        },
        { _id: false },
      ),
      required: true,
      default: () => ({ type: PlacementType.All }),
    },
    targeting: {
      type: new Schema(
        {
          geoInclude: { type: [geoRuleSchema], default: [] },
          geoExclude: { type: [geoRuleSchema], default: [] },
          /** Empty list = all devices / systems / languages. */
          devices: { type: [{ type: String, enum: Object.values(DeviceType) }], default: [] },
          os: { type: [{ type: String, enum: Object.values(OperatingSystem) }], default: [] },
          languages: { type: [String], default: [] },
          frequencyCap: {
            type: new Schema(
              {
                count: { type: Number, required: true, min: 1, max: 100 },
                periodHours: { type: Number, required: true, min: 1, max: 720 },
              },
              { _id: false },
            ),
          },
        },
        { _id: false },
      ),
      required: true,
      default: () => ({}),
    },
    status: {
      type: String,
      enum: Object.values(CampaignStatus),
      required: true,
      default: CampaignStatus.Draft,
    },
    statusHistory: { type: [statusChangeSchema], default: [] },
    submittedAt: { type: Date },
    completedAt: { type: Date },
  },
  { collection: 'campaigns', timestamps: true },
);

campaignSchema.index({ advertiserId: 1, status: 1, createdAt: -1 });
campaignSchema.index({ advertiserId: 1, createdAt: -1 });
// Ad server loads the serving set; the scheduler finds campaigns to start or end.
campaignSchema.index({ status: 1, 'schedule.startAt': 1 });
campaignSchema.index({ status: 1, 'schedule.endAt': 1 });

export type Campaign = InferSchemaType<typeof campaignSchema> & { _id: Types.ObjectId };
export const CampaignModel = model('Campaign', campaignSchema);
