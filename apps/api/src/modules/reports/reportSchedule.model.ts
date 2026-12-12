import { REPORT_SCHEDULE_FORMATS, REPORT_SCHEDULE_FREQUENCIES } from '@adspherio/shared';
import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

/**
 * A scheduled email report (RPX-04, plan 12 C15). The saved query's dates are not used: each send
 * covers yesterday (daily) or the 7 days ending yesterday (weekly), in IST.
 */
const recipientSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    /** Unset until the address confirmed (the account's own email is confirmed at once). */
    confirmedAt: { type: Date },
    /**
     * When the last confirmation email went to this address. No new one is sent while its link
     * still works (CONFIRM_LINK_DAYS); unset when none was sent (rate limit) or for the owner.
     */
    confirmSentAt: { type: Date },
  },
  { _id: false },
);

const reportScheduleSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    query: { type: Schema.Types.Mixed, required: true },
    frequency: { type: String, enum: REPORT_SCHEDULE_FREQUENCIES, required: true },
    weekday: { type: Number, min: 1, max: 7, required: true, default: 1 },
    format: { type: String, enum: REPORT_SCHEDULE_FORMATS, required: true },
    recipients: { type: [recipientSchema], required: true },
    status: { type: String, enum: ['active', 'paused'], required: true, default: 'active' },
    pausedReason: { type: String, enum: ['user', 'failures'] },
    /** IST day of the last run (sent or failed), so a day is never sent twice. */
    lastRunDay: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    lastSentAt: { type: Date },
    /** Failed sends in a row; reset by a good send. */
    failures: { type: Number, required: true, default: 0, min: 0 },
    lastError: { type: String, maxlength: 300 },
  },
  { collection: 'reportSchedules', timestamps: true, minimize: false },
);

reportScheduleSchema.index({ userId: 1, createdAt: -1 });
reportScheduleSchema.index({ status: 1, frequency: 1, weekday: 1 });

export type ReportSchedule = InferSchemaType<typeof reportScheduleSchema> & {
  _id: Types.ObjectId;
};
export const ReportScheduleModel = model('ReportSchedule', reportScheduleSchema);
