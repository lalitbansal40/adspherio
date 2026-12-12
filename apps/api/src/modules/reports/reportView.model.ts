import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

/**
 * A saved report view (RPX-02, plan 12 C13): a name and a report query, private to its user.
 * The query was validated with the report query schema when it was saved.
 */
const reportViewSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    query: { type: Schema.Types.Mixed, required: true },
  },
  { collection: 'reportViews', timestamps: true, minimize: false },
);

reportViewSchema.index({ userId: 1, updatedAt: -1 });

export type ReportView = InferSchemaType<typeof reportViewSchema> & { _id: Types.ObjectId };
export const ReportViewModel = model('ReportView', reportViewSchema);
