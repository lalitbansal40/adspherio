import type { RequestHandler } from 'express';

import { ok } from '@/lib/http';
import { valid } from '@/middleware/validate';

import { confirmSchemas, presignSchemas } from './uploads.schemas';
import * as uploadsService from './uploads.service';

export const presign: RequestHandler = async (req, res) => {
  const { body } = valid(req, presignSchemas);
  ok(res, await uploadsService.presign(body));
};

export const confirm: RequestHandler = async (req, res) => {
  const { body } = valid(req, confirmSchemas);
  ok(res, await uploadsService.confirm(body.key));
};
