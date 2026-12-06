import { afterEach, describe, expect, it, vi } from 'vitest';

import { UploadError, confirm, presign } from '@/dev/uploadClient';

const file = new File(['x'], 'a.txt', { type: 'text/plain' });

afterEach(() => vi.unstubAllGlobals());

describe('upload client', () => {
  it('sends the file metadata to presign and returns the data', async () => {
    const data = {
      uploadUrl: 'u',
      key: 'k',
      headers: { 'Content-Type': 'image/png' },
      expiresAt: 'e',
    };
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ success: true, data })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(presign(file, 'dev_test')).resolves.toEqual(data);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/uploads/presign');
    expect(JSON.parse(init.body as string)).toEqual({
      purpose: 'dev_test',
      fileName: 'a.txt',
      contentType: 'text/plain',
      size: 1,
    });
  });

  it('turns API errors into readable messages', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        Response.json(
          {
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'This file cannot be uploaded',
              details: [{ path: 'contentType', message: 'File type text/plain is not allowed.' }],
            },
          },
          { status: 400 },
        ),
      ),
    );
    await expect(confirm('k')).rejects.toThrow(
      new UploadError('This file cannot be uploaded: File type text/plain is not allowed.'),
    );
  });

  it('explains when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(confirm('k')).rejects.toThrow(/Cannot reach the API/);
  });
});
