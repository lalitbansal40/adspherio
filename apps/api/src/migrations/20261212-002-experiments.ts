import type { Migration } from '@/db/migrator';

/**
 * A/B testing (ABT-01, plan 13 D1, D2, D7, D11):
 * - the indexes of `experiments` (one open experiment per campaign: a partial unique index),
 *   `experimentStatsDaily` and the sparse experiment index on `events`, made here explicitly so
 *   the large events collection gets its index in a known step
 * - `pausedBy` on ads that are already paused: `admin` under an admin hold, else `advertiser`
 */
export const experiments: Migration = {
  name: '20261212-002-experiments',
  async up({ db }) {
    const experimentsCollection = db.collection('experiments');
    await experimentsCollection.createIndex({ campaignId: 1, status: 1 });
    await experimentsCollection.createIndex({ advertiserId: 1, createdAt: -1 });
    await experimentsCollection.createIndex({ status: 1, startedAt: 1 });
    await experimentsCollection.createIndex(
      { campaignId: 1 },
      {
        unique: true,
        name: 'campaignId_open_unique',
        partialFilterExpression: { status: { $in: ['running', 'paused'] } },
      },
    );
    const stats = db.collection('experimentStatsDaily');
    await stats.createIndex(
      { date: 1, experimentId: 1, epoch: 1, adId: 1, siteId: 1 },
      { unique: true },
    );
    await stats.createIndex({ experimentId: 1, epoch: 1 });
    await stats.createIndex({ siteId: 1, date: 1 });
    await db
      .collection('events')
      .createIndex({ experimentId: 1, experimentEpoch: 1, type: 1 }, { sparse: true });

    const ads = db.collection('ads');
    await ads.updateMany(
      { status: 'paused', pausedBy: { $exists: false }, 'adminHold.action': 'pause' },
      { $set: { pausedBy: 'admin' } },
    );
    await ads.updateMany(
      { status: 'paused', pausedBy: { $exists: false } },
      { $set: { pausedBy: 'advertiser' } },
    );
  },
  async down({ db }) {
    // Experiment data is kept; only the events index (the costly one) and the backfill go.
    await db
      .collection('events')
      .dropIndex('experimentId_1_experimentEpoch_1_type_1')
      .catch(() => undefined);
    await db
      .collection('ads')
      .updateMany({ pausedBy: { $in: ['admin', 'advertiser'] } }, { $unset: { pausedBy: '' } });
  },
};
