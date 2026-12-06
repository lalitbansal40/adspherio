import { Router } from 'express';

import type { AppEnv } from '@/app';
import { systemRouter } from '@/modules/system/system.routes';

/** All versioned API routes, mounted at /api/v1. */
export function createApiRouter(appEnv: AppEnv): Router {
  const router = Router();
  if (appEnv === 'local' || appEnv === 'test') {
    router.use('/system', systemRouter);
  }
  return router;
}
