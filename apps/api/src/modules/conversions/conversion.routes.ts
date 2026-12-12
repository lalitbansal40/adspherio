/**
 * Public conversion endpoints on the ad server (CNV-02, plan 12 C6). All answer at once and leave
 * the checks to the `conversions` queue:
 * - POST /ad/v1/conv          conv.js on the advertiser's site (text/plain JSON, no preflight)
 * - GET  /ad/v1/conv.gif      image pixel for pages without JavaScript
 * - POST /ad/v1/conv/postback server to server, signed with the advertiser's postback secret
 * No cookies are read or set. CORS is `*` without credentials (app.ts).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  ConversionGoalStatus,
  Role,
  conversionCallSchema,
  conversionGoalListQuerySchema,
  conversionGoalRequestSchema,
  conversionHitListQuerySchema,
  conversionPostbackSchema,
  objectIdSchema,
  type ConversionCall,
  type ConversionInstallDto,
} from '@adspherio/shared';
import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';

import { env } from '@/config/env';
import { enqueueConversion } from '@/jobs/queues';
import { blindIndex, decryptField } from '@/lib/crypto';
import { created, ok } from '@/lib/http';
import { logger } from '@/lib/logger';
import { LIMITS, consume } from '@/lib/rateLimit';
import { requestContext } from '@/lib/requestContext';
import { authOf, authorize } from '@/middleware/auth';
import { valid, validate } from '@/middleware/validate';
import { AdvertiserProfileModel } from '@/modules/accounts/advertiserProfile.model';
import { getSettings } from '@/modules/settings/settings.service';

import * as goals from './conversion.service';
import { ConversionGoalModel } from './conversionGoal.model';

/** A transparent 1×1 GIF. */
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
/** How old a signed postback may be (replay protection). */
export const POSTBACK_MAX_AGE_SECONDS = 300;

const ip = (req: Request) => req.ip ?? 'unknown';

/** Keyed hash of the shop's order id; the order id itself is never stored (plan 12 C17). */
export const orderHashOf = (goalKey: string, orderId: string) =>
  blindIndex('conversion-order', `${goalKey}\u0000${orderId}`);

async function queue(call: ConversionCall, source: 'script' | 'pixel' | 'postback') {
  await enqueueConversion({
    goalKey: call.g,
    ...(call.c ? { clickId: call.c } : {}),
    ...(call.v !== undefined ? { valuePaise: call.v } : {}),
    ...(call.o ? { orderHash: orderHashOf(call.g, call.o) } : {}),
    source,
    receivedAt: Date.now(),
  });
}

/** Rate limits, then queues. Over a limit, or with Redis down, the call is dropped. */
async function accept(req: Request, call: ConversionCall, source: 'script' | 'pixel') {
  try {
    await consume(LIMITS.conversionsPerIp, ip(req));
    await consume(LIMITS.conversionsPerGoal, call.g);
    await queue(call, source);
  } catch (error) {
    logger.warn({ err: error }, 'conversion not queued');
  }
}

function jsonBody(req: Request): unknown {
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as unknown;
    } catch {
      return undefined;
    }
  }
  return req.body as unknown;
}

/** Adds the conv.js and pixel routes to the ad server router. */
export function addConversionRoutes(router: Router): void {
  router.post('/conv', (async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(204).end();
    const parsed = conversionCallSchema.safeParse(jsonBody(req));
    if (parsed.success) await accept(req, parsed.data, 'script');
  }) as RequestHandler);

  router.get('/conv.gif', (async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('image/gif').send(PIXEL);
    const parsed = conversionCallSchema.safeParse(req.query);
    if (parsed.success) await accept(req, parsed.data, 'pixel');
  }) as RequestHandler);
}

/** `sha256=<hex>` of `<timestamp>.<raw body>` with the advertiser's postback secret. */
export function signPostback(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

function sameSignature(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Signed server-to-server postback. Mounted before express.json, because the signature covers the
 * raw body. Headers: `X-Adspherio-Timestamp` (Unix seconds) and `X-Adspherio-Signature`.
 */
export const conversionPostbackRouter: Router = Router();
conversionPostbackRouter.post('/', express.raw({ type: '*/*', limit: '8kb' }), (async (
  req: Request,
  res: Response,
) => {
  res.setHeader('Cache-Control', 'no-store');
  const unauthorized = () =>
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Bad signature' } });
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    body = undefined;
  }
  const parsed = conversionPostbackSchema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Send goal, clickId and optional value, orderId',
      },
    });
    return;
  }
  try {
    await consume(LIMITS.conversionsPerGoal, parsed.data.goal);
  } catch {
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many conversions' } });
    return;
  }

  const timestamp = req.get('x-adspherio-timestamp') ?? '';
  const signature = req.get('x-adspherio-signature') ?? '';
  const age = Math.abs(Date.now() / 1_000 - Number(timestamp));
  if (!/^\d{10}$/.test(timestamp) || !(age <= POSTBACK_MAX_AGE_SECONDS)) {
    unauthorized();
    return;
  }
  const goal = await ConversionGoalModel.findOne({ key: parsed.data.goal })
    .select('advertiserId')
    .lean();
  const profile = goal
    ? await AdvertiserProfileModel.findOne({ userId: goal.advertiserId })
        .select('conversionPostbackSecret')
        .lean()
    : null;
  if (!profile?.conversionPostbackSecret) {
    unauthorized();
    return;
  }
  const secret = decryptField(profile.conversionPostbackSecret);
  if (!sameSignature(signature, signPostback(secret, timestamp, raw))) {
    unauthorized();
    return;
  }

  const { goal: goalKey, clickId, value, orderId } = parsed.data;
  await queue(
    {
      g: goalKey,
      c: clickId,
      ...(value !== undefined ? { v: value } : {}),
      ...(orderId ? { o: orderId } : {}),
    },
    'postback',
  );
  res.status(202).json({ data: { status: 'queued' } });
}) as RequestHandler);

// ---------------------------------------------------------------------------------------------
// /api/v1/advertiser/conversions (CNV-01, CNV-04): goals, the hit log, the postback secret
// ---------------------------------------------------------------------------------------------

const goalIdParams = { params: z.strictObject({ id: objectIdSchema }) };
const goalListSchemas = { query: conversionGoalListQuerySchema };
const goalBodySchemas = { body: conversionGoalRequestSchema };
const goalUpdateSchemas = { ...goalIdParams, body: conversionGoalRequestSchema };
const hitListSchemas = { query: conversionHitListQuerySchema };

export const advertiserConversionsRouter: Router = Router();
advertiserConversionsRouter.use(authorize({ roles: [Role.Advertiser] }));
/** Where the install code points (CNV-04): conv.js next to the ad tag, and the ad server. */
advertiserConversionsRouter.get('/install', (async (_req, res) => {
  const business = await getSettings('business');
  const install: ConversionInstallDto = {
    scriptUrl: env.AD_TAG_URL.replace(/tag\.js(\?.*)?$/, 'conv.js'),
    adServerOrigin: (env.AD_SERVER_URL ?? env.API_PUBLIC_URL).replace(/\/+$/, ''),
    clickWindowDays: business.conversionClickWindowDays,
  };
  ok(res, install);
}) as RequestHandler);

advertiserConversionsRouter.get('/goals', validate(goalListSchemas), (async (req, res) => {
  const { query } = valid(req, goalListSchemas);
  ok(res, await goals.listGoals(authOf(req).userId, query.status));
}) as RequestHandler);
advertiserConversionsRouter.post('/goals', validate(goalBodySchemas), (async (req, res) => {
  const { body } = valid(req, goalBodySchemas);
  created(res, await goals.createGoal(authOf(req).userId, body, requestContext(req)));
}) as RequestHandler);
advertiserConversionsRouter.put('/goals/:id', validate(goalUpdateSchemas), (async (req, res) => {
  const { params, body } = valid(req, goalUpdateSchemas);
  ok(res, await goals.updateGoal(authOf(req).userId, params.id, body, requestContext(req)));
}) as RequestHandler);
advertiserConversionsRouter.post('/goals/:id/archive', validate(goalIdParams), (async (
  req,
  res,
) => {
  const { params } = valid(req, goalIdParams);
  ok(
    res,
    await goals.setGoalStatus(
      authOf(req).userId,
      params.id,
      ConversionGoalStatus.Archived,
      requestContext(req),
    ),
  );
}) as RequestHandler);
advertiserConversionsRouter.post('/goals/:id/restore', validate(goalIdParams), (async (
  req,
  res,
) => {
  const { params } = valid(req, goalIdParams);
  ok(
    res,
    await goals.setGoalStatus(
      authOf(req).userId,
      params.id,
      ConversionGoalStatus.Active,
      requestContext(req),
    ),
  );
}) as RequestHandler);
advertiserConversionsRouter.get('/hits', validate(hitListSchemas), (async (req, res) => {
  const { query } = valid(req, hitListSchemas);
  ok(res, await goals.listHits(authOf(req).userId, query.goalId));
}) as RequestHandler);
advertiserConversionsRouter.get('/postback-secret', (async (req, res) => {
  ok(res, await goals.postbackSecretStatus(authOf(req).userId));
}) as RequestHandler);
advertiserConversionsRouter.post('/postback-secret', (async (req, res) => {
  // The secret is shown once: never cached.
  res.setHeader('Cache-Control', 'no-store');
  created(res, await goals.rotatePostbackSecret(authOf(req).userId, requestContext(req)));
}) as RequestHandler);
