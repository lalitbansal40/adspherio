import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { paiseField, storedFileSchema } from '@/db/fields';

export const PAYOUT_BATCH_STATUSES = ['draft', 'approved', 'processing', 'completed'] as const;

/** All payouts of one month, reviewed and approved together (PAY-04). */
const payoutBatchSchema = new Schema(
  {
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    status: { type: String, enum: PAYOUT_BATCH_STATUSES, required: true, default: 'draft' },
    payoutCount: { type: Number, required: true, default: 0, min: 0 },
    totalNetPaise: paiseField({ required: true, default: 0 }),
    totalTdsPaise: paiseField({ required: true, default: 0 }),
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    /** Bank upload / CSV export of the batch. */
    export: { type: storedFileSchema },
    completedAt: { type: Date },
  },
  { collection: 'payoutBatches', timestamps: true },
);

payoutBatchSchema.index({ month: 1 }, { unique: true });
payoutBatchSchema.index({ status: 1, createdAt: -1 });

export type PayoutBatch = InferSchemaType<typeof payoutBatchSchema> & { _id: Types.ObjectId };
export const PayoutBatchModel = model('PayoutBatch', payoutBatchSchema);
