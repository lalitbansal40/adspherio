import { MAX_CONVERSION_VALUE_PAISE } from '@adspherio/shared';

import type { Migration } from '@/db/migrator';

/**
 * The conversion value cap now has a maximum of ₹1 crore (security review L4). A saved value above
 * it would make the business settings fail to load, so it is lowered to the maximum, with a new
 * settings version and a history row like an admin change.
 */
export const capConversionValue: Migration = {
  name: '20261212-001-cap-conversion-value',
  async up({ db }) {
    const settings = db.collection<{
      _id: string;
      values: Record<string, unknown>;
      version: number;
    }>('settings');
    const business = await settings.findOne({ _id: 'business' });
    const current = business?.values.conversionMaxValuePaise;
    if (!business || typeof current !== 'number' || current <= MAX_CONVERSION_VALUE_PAISE) return;
    const values = { ...business.values, conversionMaxValuePaise: MAX_CONVERSION_VALUE_PAISE };
    const version = business.version + 1;
    const now = new Date();
    await settings.updateOne(
      { _id: 'business', version: business.version },
      { $set: { values, version, updatedAt: now } },
    );
    await db.collection('settingsHistory').insertOne({
      key: 'business',
      version,
      before: business.values,
      after: values,
      note: 'Conversion value cap lowered to the new maximum of ₹1 crore',
      createdAt: now,
    });
  },
  async down() {
    // The old value would not load any more: nothing to undo.
  },
};
