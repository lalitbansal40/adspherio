import { Router } from 'express';

import type { AppEnv } from '@/app';
import { createSystemRouter, isSystemMounted } from '@/modules/system/system.routes';
import { uploadsRouter } from '@/modules/uploads/uploads.routes';

export interface ApiRouterOptions {
  appEnv: AppEnv;
  metricsToken: string | undefined;
}

/** All versioned API routes, mounted at /api/v1. */
export function createApiRouter({ appEnv, metricsToken }: ApiRouterOptions): Router {
  const router = Router();
  if (isSystemMounted(appEnv)) {
    router.use('/system', createSystemRouter(appEnv, metricsToken));
  }
  if (appEnv === 'local' || appEnv === 'test') {
    // TODO(AUTH-05): mount everywhere once login and ownership checks exist.
    router.use('/uploads', uploadsRouter);
  }
  return router;
}
