import { ConversionHitResult, ConversionSource } from '@adspherio/shared';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { paiseField } from '@/db/fields';

/** How long the hit log is kept (plan 12 C6, C17). */
export const CONVERSION_HIT_TTL_DAYS = 30;

/**
 * Every conversion call and what happened to it (CNV-04 "Test my setup"). Holds no personal data:
 * the click id is shortened to its last characters, the order id is not kept.
 */
const conversionHitSchema = new Schema(
  {
    at: { type: Date, required: true },
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    goalId: { type: Schema.Types.ObjectId, ref: 'ConversionGoal', required: true },
    source: { type: String, enum: Object.values(ConversionSource), required: true },
    result: { type: String, enum: Object.values(ConversionHitResult), required: true },
    clickIdEnd: { type: String, maxlength: 6 },
    valuePaise: paiseField(),
    /** The value sent was above the maximum and was cut to it (plan 12 C2). */
    valueCapped: { type: Boolean },
    /** Set when the conversion was counted. */
    campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign' },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'conversionHits', versionKey: false },
);

conversionHitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
conversionHitSchema.index({ advertiserId: 1, at: -1 });
conversionHitSchema.index({ goalId: 1, at: -1 });

export type ConversionHit = InferSchemaType<typeof conversionHitSchema> & { _id: Types.ObjectId };
export const ConversionHitModel = model('ConversionHit', conversionHitSchema);
