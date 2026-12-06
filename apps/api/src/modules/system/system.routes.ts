import { Router } from 'express';

import { validate } from '@/middleware/validate';

import * as controller from './system.controller';
import { echoSchemas, testJobSchemas } from './system.schemas';

/** Dev and test only (never mounted in staging or production). */
export const systemRouter: Router = Router();

systemRouter.post('/echo', validate(echoSchemas), controller.echo);
systemRouter.post('/jobs/test', validate(testJobSchemas), controller.enqueueTestJob);
