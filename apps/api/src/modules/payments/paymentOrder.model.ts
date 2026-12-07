import { PaymentStatus } from '@adspherio/shared';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

import { paiseField, statusChangeSchema } from '@/db/fields';

/**
 * One wallet top-up through Razorpay (WAL-02). The advertiser pays credit + GST; the wallet gets
 * `creditPaise` exactly once (unique ledger idempotency key `payment:<razorpayPaymentId>`).
 */
const paymentOrderSchema = new Schema(
  {
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Our receipt id sent to Razorpay (unique, max 40 characters). */
    receipt: { type: String, required: true, maxlength: 40 },
    razorpayOrderId: { type: String, required: true },
    razorpayPaymentId: { type: String },
    status: {
      type: String,
      enum: Object.values(PaymentStatus),
      required: true,
      default: PaymentStatus.Created,
    },
    statusHistory: { type: [statusChangeSchema], default: [] },
    creditPaise: paiseField({ required: true }),
    gstPaise: paiseField({ required: true }),
    totalPaise: paiseField({ required: true }),
    /** upi | card | netbanking | wallet (from Razorpay). */
    method: { type: String, maxlength: 30 },
    failureReason: { type: String, maxlength: 500 },
    capturedAt: { type: Date },
    refundedPaise: paiseField({ required: true, default: 0 }),
    ledgerEntryId: { type: Schema.Types.ObjectId, ref: 'LedgerEntry' },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
  },
  { collection: 'paymentOrders', timestamps: true },
);

paymentOrderSchema.index({ receipt: 1 }, { unique: true });
paymentOrderSchema.index({ razorpayOrderId: 1 }, { unique: true });
paymentOrderSchema.index({ razorpayPaymentId: 1 }, { unique: true, sparse: true });
paymentOrderSchema.index({ advertiserId: 1, createdAt: -1 });
paymentOrderSchema.index({ status: 1, createdAt: -1 });

export type PaymentOrder = InferSchemaType<typeof paymentOrderSchema> & { _id: Types.ObjectId };
export const PaymentOrderModel = model('PaymentOrder', paymentOrderSchema);
