/**
 * Pre-deploy command on Render: `node dist/migrate.js` runs before a new release gets traffic.
 * TODO(DB-03): run the real database migrations (indexes, data changes) here.
 */
import './instrument';

import { logger } from '@/lib/logger';

logger.info('no migrations yet');
process.exit(0);
