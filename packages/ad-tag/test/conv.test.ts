import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { conversionBody, rememberClickId } from '../src/conv';

const ID = 'abcdefghijklmnop1234';

function clearCookies(): void {
  for (const part of document.cookie.split('; ')) {
    const name = part.split('=')[0];
    if (name) document.cookie = `${name}=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/`;
  }
}

describe('conv.js (CNV-02)', () => {
  beforeEach(clearCookies);
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('stores the click id from the landing URL and reads it on later pages', () => {
    window.history.replaceState(null, '', `/product?adsp_cid=${ID}&x=1`);
    expect(rememberClickId()).toBe(ID);
    expect(document.cookie).toContain(`_adsp_cid=${ID}`);
    window.history.replaceState(null, '', '/thank-you');
    expect(rememberClickId()).toBe(ID);
  });

  it('ignores malformed click ids', () => {
    window.history.replaceState(null, '', '/?adsp_cid=<script>');
    expect(rememberClickId()).toBeUndefined();
    expect(document.cookie).not.toContain('_adsp_cid');
  });

  it('builds the call: goal required, value and order id when valid', () => {
    expect(conversionBody({ goal: 'short' }, ID)).toBeNull();
    expect(
      conversionBody({ goal: 'goalkey_purchase_0001', value: '999.5', orderId: 42 }, ID),
    ).toEqual({ g: 'goalkey_purchase_0001', c: ID, v: 999.5, o: '42' });
    expect(
      conversionBody({ goal: 'goalkey_purchase_0001', value: -1, orderId: '  ' }, undefined),
    ).toEqual({ g: 'goalkey_purchase_0001' });
  });

  it('runs queued commands once loaded and sends them with sendBeacon', async () => {
    window.history.replaceState(null, '', `/?adsp_cid=${ID}`);
    const beacons: { url: string; body: string }[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      sendBeacon: (url: string, blob: Blob) => {
        void blob.text().then((body) => beacons.push({ url, body }));
        return true;
      },
    });
    const win = window as Window & { adsp?: ((...args: unknown[]) => void) & { q?: unknown[][] } };
    const stub = ((...args: unknown[]) => {
      (stub.q ??= []).push(args);
    }) as ((...args: unknown[]) => void) & { q?: unknown[][] };
    win.adsp = stub;
    win.adsp('convert', { goal: 'goalkey_purchase_0001', value: 10 });
    vi.resetModules();
    await import('../src/conv');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(beacons).toHaveLength(1);
    expect(beacons[0]?.url).toMatch(/\/ad\/v1\/conv$/);
    expect(JSON.parse(beacons[0]?.body ?? '{}')).toEqual({
      g: 'goalkey_purchase_0001',
      c: ID,
      v: 10,
    });
    // A bad command never throws into the page.
    expect(() => win.adsp?.('convert', { goal: 1 })).not.toThrow();
    delete win.adsp;
  });
});
