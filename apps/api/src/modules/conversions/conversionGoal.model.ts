import { ConversionCounting, ConversionGoalStatus, ConversionGoalType } from '@adspherio/shared';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { paiseField } from '@/db/fields';

/**
 * What an advertiser counts as a conversion (CNV-01, plan 12 C8): a purchase, sign-up or lead.
 * `key` is public (it is in the snippet on the advertiser's site) and only names the goal.
 */
const conversionGoalSchema = new Schema(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    type: { type: String, enum: Object.values(ConversionGoalType), required: true },
    counting: { type: String, enum: Object.values(ConversionCounting), required: true },
    defaultValuePaise: paiseField(),
    status: {
      type: String,
      enum: Object.values(ConversionGoalStatus),
      required: true,
      default: ConversionGoalStatus.Active,
    },
    key: { type: String, required: true, minlength: 16, maxlength: 32 },
    lastHitAt: { type: Date },
  },
  { collection: 'conversionGoals', timestamps: true },
);

conversionGoalSchema.index({ key: 1 }, { unique: true });
conversionGoalSchema.index({ advertiserId: 1, status: 1, createdAt: -1 });

export type ConversionGoal = InferSchemaType<typeof conversionGoalSchema> & {
  _id: Types.ObjectId;
};
export const ConversionGoalModel = model('ConversionGoal', conversionGoalSchema);
