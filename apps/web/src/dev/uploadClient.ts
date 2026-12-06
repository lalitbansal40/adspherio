import { webEnv } from '@/config/env';

export interface PresignResponse {
  uploadUrl: string;
  key: string;
  headers: { 'Content-Type': string };
  expiresAt: string;
}

export interface ConfirmResponse {
  key: string;
  url?: string;
}

interface ApiErrorBody {
  success: false;
  error: { code: string; message: string; details?: { path: string; message: string }[] };
}

/** An API or storage error with a message a person can read. */
export class UploadError extends Error {}

function readableError(body: unknown, fallback: string): string {
  const error = (body as Partial<ApiErrorBody> | null)?.error;
  if (!error) return fallback;
  const details = error.details?.map((d) => d.message).join(' ');
  return details ? `${error.message}: ${details}` : error.message;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${webEnv.VITE_API_URL}/api/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new UploadError('Cannot reach the API. Is `pnpm dev` running?');
  }
  const json = (await res.json().catch(() => null)) as { data?: T } | null;
  if (!res.ok || !json?.data)
    throw new UploadError(readableError(json, `Request failed (${res.status})`));
  return json.data;
}

export const presign = (file: File, purpose: string) =>
  postJson<PresignResponse>('/uploads/presign', {
    purpose,
    fileName: file.name,
    contentType: file.type,
    size: file.size,
  });

export const confirm = (key: string) => postJson<ConfirmResponse>('/uploads/confirm', { key });

/** PUTs the file straight to storage. XHR (not fetch) because it reports upload progress. */
export function putWithProgress(
  { uploadUrl, headers }: PresignResponse,
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', headers['Content-Type']);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new UploadError(`Storage rejected the upload (HTTP ${xhr.status})`));
    };
    xhr.onerror = () =>
      reject(new UploadError('Upload failed. Is storage running and is bucket CORS set?'));
    xhr.send(file);
  });
}
