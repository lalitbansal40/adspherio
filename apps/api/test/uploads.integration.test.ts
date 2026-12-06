import { randomUUID } from 'node:crypto';

import { PutObjectCommand } from '@aws-sdk/client-s3';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { createApp } from '@/app';
import { env } from '@/config/env';
import {
  bucketName,
  closeStorage,
  deleteObject,
  getS3,
  headObject,
  signedDownloadUrl,
  type BucketKind,
} from '@/lib/storage';

import { isReachable, warnSkipped } from './helpers/services';

const s3Up = await isReachable(env.S3_ENDPOINT, 9000);
if (!s3Up) warnSkipped('S3 storage', env.S3_ENDPOINT);

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

const app = createApp({ appEnv: 'test' });
const created: { bucket: BucketKind; key: string }[] = [];

afterAll(async () => {
  if (s3Up) await Promise.all(created.map(({ bucket, key }) => deleteObject(bucket, key)));
  closeStorage();
});

async function presign(body: Record<string, unknown>) {
  return request(app).post('/api/v1/uploads/presign').send(body);
}

async function put(uploadUrl: string, contentType: string, data: Buffer) {
  return fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: data });
}

describe('POST /api/v1/uploads/presign (validation only)', () => {
  it('rejects a type the purpose does not allow', async () => {
    const res = await presign({
      purpose: 'dev_test',
      fileName: 'a.txt',
      contentType: 'text/plain',
      size: 10,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('contentType');
  });

  it('rejects a file that is too big', async () => {
    const res = await presign({
      purpose: 'dev_test',
      fileName: 'a.png',
      contentType: 'image/png',
      size: 50 * 1024 * 1024,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('size');
  });

  it('rejects unknown fields and unknown purposes', async () => {
    expect(
      (
        await presign({
          purpose: 'dev_test',
          fileName: 'a.png',
          contentType: 'image/png',
          size: 1,
          x: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (await presign({ purpose: 'avatar', fileName: 'a.png', contentType: 'image/png', size: 1 }))
        .status,
    ).toBe(400);
  });

  it('rejects a confirm key we did not create', async () => {
    const res = await request(app)
      .post('/api/v1/uploads/confirm')
      .send({ key: '../../etc/passwd' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe.skipIf(!s3Up)('upload flow (real S3 storage)', () => {
  it('presign → PUT → confirm moves the file to its final path', async () => {
    const presigned = await presign({
      purpose: 'dev_test',
      fileName: 'My Photo (1).png',
      contentType: 'image/png',
      size: PNG.length,
    });
    expect(presigned.status).toBe(200);
    const { uploadUrl, key, headers, expiresAt } = presigned.body.data;
    expect(key).toMatch(/^tmp\/dev_test\/[0-9a-f-]{36}\.png$/);
    expect(key).not.toContain('Photo');
    expect(headers).toEqual({ 'Content-Type': 'image/png' });
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now() + 290_000);

    expect((await put(uploadUrl, 'image/png', PNG)).status).toBe(200);

    const confirmed = await request(app).post('/api/v1/uploads/confirm').send({ key });
    expect(confirmed.status).toBe(200);
    const { key: finalKey, url } = confirmed.body.data;
    created.push({ bucket: 'public', key: finalKey });
    expect(finalKey).toMatch(/^dev-test\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/);
    expect(url).toBe(`${env.PUBLIC_ASSETS_URL}/${finalKey}`);

    expect(await headObject('public', finalKey)).toEqual({
      size: PNG.length,
      contentType: 'image/png',
    });
    expect(await headObject('public', key)).toBeNull(); // gone from tmp/
    const publicRead = await fetch(url);
    expect(publicRead.status).toBe(200);
  });

  it('the presigned URL only accepts the signed Content-Type', async () => {
    const { uploadUrl } = (
      await presign({
        purpose: 'dev_test',
        fileName: 'a.png',
        contentType: 'image/png',
        size: PNG.length,
      })
    ).body.data;
    expect((await put(uploadUrl, 'text/html', PNG)).status).toBe(403);
  });

  it('rejects and deletes a file whose real type is wrong', async () => {
    const key = `tmp/dev_test/${randomUUID()}.png`;
    await getS3().send(
      new PutObjectCommand({
        Bucket: bucketName('public'),
        Key: key,
        Body: 'not an image',
        ContentType: 'text/plain',
      }),
    );
    const res = await request(app).post('/api/v1/uploads/confirm').send({ key });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await headObject('public', key)).toBeNull();
  });

  it('rejects and deletes a renamed file (.txt saved as .png)', async () => {
    const { uploadUrl, key } = (
      await presign({
        purpose: 'dev_test',
        fileName: 'notes.png',
        contentType: 'image/png',
        size: 12,
      })
    ).body.data;
    expect((await put(uploadUrl, 'image/png', Buffer.from('hello world\n'))).status).toBe(200);
    const res = await request(app).post('/api/v1/uploads/confirm').send({ key });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toMatch(/renamed/);
    expect(await headObject('public', key)).toBeNull();
  });

  it('rejects and deletes a file bigger than declared and allowed', async () => {
    const { uploadUrl, key } = (
      await presign({ purpose: 'dev_test', fileName: 'a.png', contentType: 'image/png', size: 100 })
    ).body.data;
    expect((await put(uploadUrl, 'image/png', Buffer.alloc(2 * 1024 * 1024 + 1))).status).toBe(200);
    const res = await request(app).post('/api/v1/uploads/confirm').send({ key });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('size');
    expect(await headObject('public', key)).toBeNull();
  });

  it('returns NOT_FOUND when the file was never uploaded', async () => {
    const res = await request(app)
      .post('/api/v1/uploads/confirm')
      .send({ key: `tmp/dev_test/${randomUUID()}.png` });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('private files: 403 without a signed link, readable with one', async () => {
    const { uploadUrl, key } = (
      await presign({
        purpose: 'kyc_document',
        fileName: 'pan.pdf',
        contentType: 'application/pdf',
        size: PDF.length,
      })
    ).body.data;
    expect((await put(uploadUrl, 'application/pdf', PDF)).status).toBe(200);
    const confirmed = await request(app).post('/api/v1/uploads/confirm').send({ key });
    expect(confirmed.status).toBe(200);
    expect(Object.keys(confirmed.body.data)).toEqual(['key']); // no public URL
    const finalKey: string = confirmed.body.data.key;
    created.push({ bucket: 'private', key: finalKey });
    expect(finalKey).toMatch(/^kyc\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);

    const anonymous = await fetch(`${env.S3_ENDPOINT}/${bucketName('private')}/${finalKey}`);
    expect(anonymous.status).toBe(403);

    const signed = await fetch(await signedDownloadUrl('private', finalKey));
    expect(signed.status).toBe(200);
    expect(Buffer.from(await signed.arrayBuffer()).equals(PDF)).toBe(true);
  });
});
