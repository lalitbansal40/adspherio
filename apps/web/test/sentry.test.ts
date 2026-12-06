import { describe, expect, it } from 'vitest';

import { parseWebEnv } from '@/config/env';
import { initWebSentry, scrubEvent } from '@/lib/sentry';

describe('web Sentry', () => {
  it('stays off without a DSN', () => {
    expect(initWebSentry(parseWebEnv({}))).toBe(false);
  });

  it('rejects a DSN that is not a URL', () => {
    expect(() => parseWebEnv({ VITE_SENTRY_DSN: 'nope' })).toThrow();
  });

  it('removes cookies, bodies and query strings; keeps only the user id', () => {
    const event = scrubEvent({
      request: { url: '/x', cookies: { a: 'b' }, data: '{"email":"a@b.c"}', query_string: 't=1' },
      user: { id: 'u1', email: 'a@b.c' },
    });
    expect(event).toEqual({ request: { url: '/x' }, user: { id: 'u1' } });
  });
});
