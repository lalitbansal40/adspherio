import { describe, expect, it } from 'vitest';

import { parseWebEnv } from '@/config/env';

describe('parseWebEnv', () => {
  it('applies defaults', () => {
    expect(parseWebEnv({})).toEqual({
      VITE_API_URL: '/api',
      VITE_APP_ENV: 'local',
      VITE_SENTRY_DSN: '',
    });
  });

  it('rejects an unknown app env', () => {
    expect(() => parseWebEnv({ VITE_APP_ENV: 'qa' })).toThrow();
  });
});
