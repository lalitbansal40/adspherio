import type { RequestHandler } from 'express';

import { ok } from '@/lib/http';
import { valid } from '@/middleware/validate';

import { echoSchemas } from './system.schemas';
import * as systemService from './system.service';

export const echo: RequestHandler = (req, res) => {
  const { body } = valid(req, echoSchemas);
  ok(res, systemService.echo(body));
};
