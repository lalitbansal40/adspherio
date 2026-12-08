/**
 * Site directory for advertisers (CMP-07, plan 06 A11): approved sites of active publishers.
 * Approximate daily impressions come from the stats in M7; until then they are empty.
 */
import { AccountStatus, SiteStatus, buildPageMeta, type PageMeta } from '@adspherio/shared';
import { Types, trusted, type QueryFilter } from 'mongoose';

import { SiteModel, type Site } from '@/modules/sites/site.model';
import { UserModel } from '@/modules/users/user.model';

export interface DirectorySite {
  id: string;
  name: string;
  domain: string;
  primaryCategory: string;
  secondaryCategory: string | null;
  language: string;
  approxDailyImpressions: number | null;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function listDirectory(filter: {
  page: number;
  limit: number;
  q?: string | undefined;
  category?: string | undefined;
  ids?: string[] | undefined;
}): Promise<{ items: DirectorySite[]; meta: PageMeta }> {
  const activePublishers = await UserModel.find({
    role: 'publisher',
    status: AccountStatus.Active,
  }).distinct('_id');
  const query: QueryFilter<Site> = {
    status: SiteStatus.Approved,
    publisherId: trusted({ $in: activePublishers }),
  };
  if (filter.ids?.length)
    query._id = trusted({ $in: filter.ids.map((id) => new Types.ObjectId(id)) });
  if (filter.category)
    query.$and = [
      { $or: [{ primaryCategory: filter.category }, { secondaryCategory: filter.category }] },
    ];
  if (filter.q) {
    const pattern = new RegExp(escapeRegex(filter.q.toLowerCase()), 'i');
    query.$or = [{ domain: trusted({ $regex: pattern }) }, { name: trusted({ $regex: pattern }) }];
  }
  const [rows, total] = await Promise.all([
    SiteModel.find(query)
      .sort({ name: 1 })
      .skip((filter.page - 1) * filter.limit)
      .limit(filter.limit)
      .select('name domain primaryCategory secondaryCategory language')
      .lean(),
    SiteModel.countDocuments(query),
  ]);
  return {
    items: rows.map((row) => ({
      id: row._id.toString(),
      name: row.name,
      domain: row.domain,
      primaryCategory: row.primaryCategory,
      secondaryCategory: row.secondaryCategory ?? null,
      language: row.language,
      approxDailyImpressions: null,
    })),
    meta: buildPageMeta(filter.page, filter.limit, total),
  };
}
