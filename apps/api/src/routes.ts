import { Router } from 'express';

import type { AppEnv } from '@/app';
import { advertiserProfileRouter, publisherProfileRouter } from '@/modules/accounts/profile.routes';
import { adminRouter } from '@/modules/admin/admin.routes';
import { createAuthRouter } from '@/modules/auth/auth.routes';
import { meRouter } from '@/modules/me/me.routes';
import { notificationsRouter } from '@/modules/notifications/notification.routes';
import { createSystemRouter, isSystemMounted } from '@/modules/system/system.routes';
import { uploadsRouter } from '@/modules/uploads/uploads.routes';

export interface ApiRouterOptions {
  appEnv: AppEnv;
  metricsToken: string | undefined;
  /** Web app origins (CORS allowlist), also used by the CSRF check. */
  allowedOrigins: ReadonlySet<string>;
}

/** All versioned API routes, mounted at /api/v1. */
export function createApiRouter({
  appEnv,
  metricsToken,
  allowedOrigins,
}: ApiRouterOptions): Router {
  const router = Router();
  router.use('/auth', createAuthRouter(allowedOrigins));
  router.use('/me', meRouter);
  router.use('/notifications', notificationsRouter);
  router.use('/advertiser/profile', advertiserProfileRouter);
  router.use('/publisher/profile', publisherProfileRouter);
  router.use('/admin', adminRouter);
  if (isSystemMounted(appEnv)) {
    router.use('/system', createSystemRouter(appEnv, metricsToken));
  }
  if (appEnv === 'local' || appEnv === 'test') {
    // TODO(AUTH-05): mount everywhere once login and ownership checks exist.
    router.use('/uploads', uploadsRouter);
  }
  return router;
}
