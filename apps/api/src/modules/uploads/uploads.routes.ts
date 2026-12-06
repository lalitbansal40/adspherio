import { Router } from 'express';

import { validate } from '@/middleware/validate';

import * as controller from './uploads.controller';
import { confirmSchemas, presignSchemas } from './uploads.schemas';

/**
 * Direct-to-storage uploads: presign → browser PUT → confirm.
 * Mounted in local and test only for now.
 * TODO(AUTH-05): require login, check the purpose against the user's role and record the owner.
 */
export const uploadsRouter: Router = Router();

uploadsRouter.post('/presign', validate(presignSchemas), controller.presign);
uploadsRouter.post('/confirm', validate(confirmSchemas), controller.confirm);
