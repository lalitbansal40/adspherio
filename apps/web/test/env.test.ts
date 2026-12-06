import { describe, expect, it } from 'vitest';

import { parseWebEnv } from '@/config/env';

describe('parseWebEnv', () => {
  it('applies defaults', () => {
    expect(parseWebEnv({})).toEqual({
      VITE_API_URL: '',
      VITE_APP_ENV: 'local',
      VITE_SENTRY_DSN: '',
      VITE_GIT_SHA: '',
    });
  });

  it('accepts an API origin and rejects a path', () => {
    expect(parseWebEnv({ VITE_API_URL: 'https://api.adspherio.com' }).VITE_API_URL).toBe(
      'https://api.adspherio.com',
    );
    expect(() => parseWebEnv({ VITE_API_URL: 'https://api.adspherio.com/v1' })).toThrow();
  });

  it('rejects an unknown app env', () => {
    expect(() => parseWebEnv({ VITE_APP_ENV: 'qa' })).toThrow();
  });
});
