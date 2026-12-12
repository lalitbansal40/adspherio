/** Where background exports are kept (private bucket, one folder per user, plan 09 R8). */
import { headObject, putObject, signedDownloadUrl } from '@/lib/storage';

/** Storage key of a background export (removed by the `exports/` lifecycle rule after 2 days). */
export const exportKey = (userId: string, exportId: string) => `exports/${userId}/${exportId}`;
const keyFor = exportKey;
/**
 * Storage key of a scheduled report file (RPX-04). Their email links work 7 days, so they have a
 * prefix of their own with an 8-day lifecycle rule (infra/s3/lifecycle-tmp.json).
 */
export const scheduledReportKey = (userId: string, fileId: string) =>
  `scheduled-reports/${userId}/${fileId}`;
export const EXPORT_ID = /^[0-9a-f-]{36}\.(csv|xlsx|pdf)$/;
/** Links in the "export ready" notification work for this long. */
export const EXPORT_KEEP_HOURS = 24;

export async function putPrivateFile(
  userId: string,
  exportId: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await putObject('private', keyFor(userId, exportId), body, contentType);
}

export async function putScheduledReportFile(
  userId: string,
  fileId: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await putObject('private', scheduledReportKey(userId, fileId), body, contentType);
}

/** A short-lived download link for the user's own export; null when it does not exist (or is old). */
export async function getSignedUrlFor(userId: string, exportId: string): Promise<string | null> {
  if (!EXPORT_ID.test(exportId)) return null;
  const info = await headObject('private', keyFor(userId, exportId));
  if (!info) return null;
  if (info.lastModified && Date.now() - info.lastModified.getTime() > EXPORT_KEEP_HOURS * 3_600_000)
    return null;
  return signedDownloadUrl(
    'private',
    keyFor(userId, exportId),
    300,
    `adspherio-report.${exportId.split('.')[1]}`,
  );
}
