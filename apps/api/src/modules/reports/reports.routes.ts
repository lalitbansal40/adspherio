import {
  Role,
  objectIdSchema,
  reportExportQuerySchema,
  reportLinkSchema,
  reportQuerySchema,
  reportScheduleRequestSchema,
  reportViewRequestSchema,
  videoFunnelQuerySchema,
} from '@adspherio/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { getQueue, QUEUE, SYSTEM_JOB } from '@/jobs/queues';
import { badRequest, notFound } from '@/lib/errors';
import { LIMITS, rateLimit } from '@/lib/rateLimit';
import { requestContext } from '@/lib/requestContext';
import { created, noContent, ok } from '@/lib/http';
import { authOf, authorize } from '@/middleware/auth';
import { valid, validate } from '@/middleware/validate';

import { EXPORT_ID } from './export.storage';
import {
  EXPORT_NOW_ROWS,
  buildFile,
  buildPdf,
  collectRows,
  exportFileName,
  getSignedUrlFor,
} from './export.service';
import { runReport, type ReportScope } from './reports.service';
import * as schedules from './reportSchedules.service';
import * as views from './reportViews.service';
import { videoFunnel } from './videoFunnel.service';

const listSchemas = { query: reportQuerySchema };
const exportSchemas = { query: reportExportQuerySchema };
const funnelSchemas = { query: videoFunnelQuerySchema };
const downloadSchemas = { params: z.strictObject({ exportId: z.string().regex(EXPORT_ID) }) };
const viewBodySchemas = { body: reportViewRequestSchema };
const viewIdSchemas = { params: z.strictObject({ id: objectIdSchema }) };
const viewUpdateSchemas = { ...viewIdSchemas, ...viewBodySchemas };
const scheduleBodySchemas = { body: reportScheduleRequestSchema };
const scheduleIdSchemas = viewIdSchemas;
const scheduleUpdateSchemas = { ...scheduleIdSchemas, ...scheduleBodySchemas };
const linkSchemas = { body: reportLinkSchema };

const scopeOf = (req: Parameters<RequestHandler>[0]): ReportScope => {
  const auth = authOf(req);
  return { role: auth.role, userId: auth.userId };
};

/** /api/v1/reports (RPT-01, RPT-06): every role, scoped to what they own. */
export const reportsRouter: Router = Router();
reportsRouter.use(authorize({ roles: [Role.Admin, Role.Advertiser, Role.Publisher] }));

reportsRouter.get('/', validate(listSchemas), (async (req, res) => {
  const { query } = valid(req, listSchemas);
  res.setHeader('Cache-Control', 'private, max-age=30');
  ok(res, await runReport(query, scopeOf(req)));
}) as RequestHandler);

/** Video funnel (RPX-05): starts, quartiles, completes, skips and mutes from the daily rollup. */
reportsRouter.get('/video-funnel', validate(funnelSchemas), (async (req, res) => {
  const { query } = valid(req, funnelSchemas);
  res.setHeader('Cache-Control', 'private, max-age=30');
  ok(res, await videoFunnel(query, scopeOf(req)));
}) as RequestHandler);

reportsRouter.get('/export', validate(exportSchemas), (async (req, res) => {
  const { query } = valid(req, exportSchemas);
  const scope = scopeOf(req);
  const { format, ...report } = query;
  if (format === 'pdf') {
    // A PDF holds at most 1,000 rows, so it is always made at once.
    const file = await buildPdf(report, scope);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${exportFileName(report, 'pdf')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.body);
    return;
  }
  const first = await runReport({ ...report, page: 1, limit: 1 }, scope);
  if (first.meta.total > EXPORT_NOW_ROWS) {
    // Big export (R8): made in the background, announced by a notification.
    await getQueue(QUEUE.system).add(SYSTEM_JOB.reportsExport, { scope, query: report, format });
    res.status(202).json({ success: true, data: { queued: true, rows: first.meta.total } });
    return;
  }
  const { rows } = await collectRows(report, scope, EXPORT_NOW_ROWS);
  const file = await buildFile(rows, scope.role, format);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${exportFileName(report, format)}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(file.body);
}) as RequestHandler);

/** A fresh 5-minute link to one of the user's own background exports. */
reportsRouter.get('/exports/:exportId', validate(downloadSchemas), (async (req, res) => {
  const { params } = valid(req, downloadSchemas);
  const url = await getSignedUrlFor(authOf(req).userId, params.exportId);
  if (!url) throw notFound('This export has expired. Please export the report again');
  ok(res, { url });
}) as RequestHandler);

/** Saved views (RPX-02): private to the user who saved them. */
reportsRouter.get('/views', (async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  ok(res, await views.listViews(authOf(req).userId));
}) as RequestHandler);

reportsRouter.post('/views', validate(viewBodySchemas), (async (req, res) => {
  const { body } = valid(req, viewBodySchemas);
  created(res, await views.createView(authOf(req).userId, body));
}) as RequestHandler);

reportsRouter.put('/views/:id', validate(viewUpdateSchemas), (async (req, res) => {
  const { params, body } = valid(req, viewUpdateSchemas);
  ok(res, await views.updateView(authOf(req).userId, params.id, body));
}) as RequestHandler);

reportsRouter.delete('/views/:id', validate(viewIdSchemas), (async (req, res) => {
  const { params } = valid(req, viewIdSchemas);
  await views.removeView(authOf(req).userId, params.id);
  noContent(res);
}) as RequestHandler);

/** Scheduled email reports (RPX-04): private to the user who made them. */
reportsRouter.get('/schedules', (async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  ok(res, await schedules.listSchedules(authOf(req).userId));
}) as RequestHandler);

/** Saving a schedule can send confirmation emails, so it has a limit of its own (review H1). */
const scheduleSaveLimit = rateLimit(LIMITS.reportSchedulesPerUser, (req) => authOf(req).userId);

reportsRouter.post('/schedules', scheduleSaveLimit, validate(scheduleBodySchemas), (async (
  req,
  res,
) => {
  const { body } = valid(req, scheduleBodySchemas);
  created(res, await schedules.createSchedule(authOf(req).userId, body, requestContext(req)));
}) as RequestHandler);

reportsRouter.put('/schedules/:id', scheduleSaveLimit, validate(scheduleUpdateSchemas), (async (
  req,
  res,
) => {
  const { params, body } = valid(req, scheduleUpdateSchemas);
  ok(res, await schedules.updateSchedule(authOf(req).userId, params.id, body, requestContext(req)));
}) as RequestHandler);

reportsRouter.post('/schedules/:id/pause', validate(scheduleIdSchemas), (async (req, res) => {
  const { params } = valid(req, scheduleIdSchemas);
  ok(res, await schedules.setScheduleStatus(authOf(req).userId, params.id, 'paused'));
}) as RequestHandler);

reportsRouter.post('/schedules/:id/resume', validate(scheduleIdSchemas), (async (req, res) => {
  const { params } = valid(req, scheduleIdSchemas);
  ok(res, await schedules.setScheduleStatus(authOf(req).userId, params.id, 'active'));
}) as RequestHandler);

reportsRouter.delete('/schedules/:id', validate(scheduleIdSchemas), (async (req, res) => {
  const { params } = valid(req, scheduleIdSchemas);
  await schedules.removeSchedule(authOf(req).userId, params.id, requestContext(req));
  noContent(res);
}) as RequestHandler);

/**
 * /api/v1/public/report-links: confirm or unsubscribe from a report email (no login; the link is
 * signed). POST only, so mail scanners that open links change nothing.
 */
export const reportLinksRouter: Router = Router();

for (const action of ['confirm', 'unsubscribe'] as const) {
  reportLinksRouter.post(
    `/${action}`,
    rateLimit(LIMITS.reportLinksPerIp),
    validate(linkSchemas),
    (async (req, res) => {
      const { body } = valid(req, linkSchemas);
      const done =
        action === 'confirm'
          ? await schedules.confirmRecipient(body.token)
          : await schedules.unsubscribeRecipient(body.token);
      if (!done) throw badRequest('This link is not valid or has expired');
      ok(res, { done: true });
    }) as RequestHandler,
  );
}
