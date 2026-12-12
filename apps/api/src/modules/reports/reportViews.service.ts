/** Saved report views (RPX-02, plan 12 C13): at most MAX_REPORT_VIEWS per user. */
import {
  MAX_REPORT_VIEWS,
  reportQuerySchema,
  type ReportViewDto,
  type reportViewRequestSchema,
} from '@adspherio/shared';
import { Types } from 'mongoose';
import type { z } from 'zod';

import { badRequest, notFound } from '@/lib/errors';

import { ReportViewModel, type ReportView } from './reportView.model';

type ViewInput = z.output<typeof reportViewRequestSchema>;

function toDto(view: ReportView): ReportViewDto {
  return {
    id: view._id.toString(),
    name: view.name,
    // Parsed again so an old row never sends a query the report screen cannot use.
    query: reportQuerySchema.parse(view.query),
    createdAt: view.createdAt.toISOString(),
    updatedAt: view.updatedAt.toISOString(),
  };
}

/** Page and limit are not part of a view: it always opens on the first page. */
const stored = (query: ViewInput['query']) => {
  const { page: _page, ...rest } = query;
  return rest;
};

export async function listViews(userId: string): Promise<ReportViewDto[]> {
  const rows = await ReportViewModel.find({ userId: new Types.ObjectId(userId) })
    .sort({ updatedAt: -1 })
    .limit(MAX_REPORT_VIEWS)
    .lean<ReportView[]>();
  return rows.map(toDto);
}

export async function createView(userId: string, input: ViewInput): Promise<ReportViewDto> {
  const owner = new Types.ObjectId(userId);
  if ((await ReportViewModel.countDocuments({ userId: owner })) >= MAX_REPORT_VIEWS)
    throw badRequest(
      `You can save up to ${String(MAX_REPORT_VIEWS)} views. Delete one to save another`,
      [{ path: 'name', message: 'Too many saved views' }],
    );
  const view = await ReportViewModel.create({
    userId: owner,
    name: input.name,
    query: stored(input.query),
  });
  return toDto(view.toObject<ReportView>());
}

export async function updateView(
  userId: string,
  id: string,
  input: ViewInput,
): Promise<ReportViewDto> {
  const view = await ReportViewModel.findOneAndUpdate(
    { _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) },
    { $set: { name: input.name, query: stored(input.query) } },
    { returnDocument: 'after' },
  ).lean<ReportView>();
  if (!view) throw notFound('Saved view not found');
  return toDto(view);
}

export async function removeView(userId: string, id: string): Promise<void> {
  const result = await ReportViewModel.deleteOne({
    _id: new Types.ObjectId(id),
    userId: new Types.ObjectId(userId),
  });
  if (result.deletedCount === 0) throw notFound('Saved view not found');
}
