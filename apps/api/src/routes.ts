import { Router } from 'express';

import type { AppEnv } from '@/app';
import { systemRouter } from '@/modules/system/system.routes';
import { uploadsRouter } from '@/modules/uploads/uploads.routes';

/** All versioned API routes, mounted at /api/v1. */
export function createApiRouter(appEnv: AppEnv): Router {
  const router = Router();
  if (appEnv === 'local' || appEnv === 'test') {
    router.use('/system', systemRouter);
    // TODO(AUTH-05): mount everywhere once login and ownership checks exist.
    router.use('/uploads', uploadsRouter);
  }
  return router;
}
