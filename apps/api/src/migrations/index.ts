/**
 * Every migration, in order (DB-03). Add new ones at the end; `pnpm db:migrate:create <name>`
 * writes the file and the line here. Never edit or reorder a migration that has run anywhere.
 */
import type { Migration } from '@/db/migrator';

import { seedCategories } from './20261207-001-seed-categories';
import { seedSettings } from './20261207-002-seed-settings';
import { seedGeo } from './20261207-003-seed-geo';

export const MIGRATIONS: readonly Migration[] = [seedCategories, seedSettings, seedGeo];
