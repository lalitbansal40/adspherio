import { describe, expect, it } from 'vitest';

import { parseEnv } from '@/config/env';

const valid = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  PORT: '4100',
  LOG_LEVEL: 'silent',
  API_PUBLIC_URL: 'http://localhost:4100',
  WEB_APP_URL: 'http://localhost:5173',
  CORS_ORIGINS: 'http://localhost:5173, https://app.adspherio.com',
  TRUST_PROXY: '0',
  MONGODB_URI: 'mongodb://localhost:27017/adspherio_test?directConnection=true',
};

describe('parseEnv', () => {
  it('parses a valid environment', () => {
    const result = parseEnv(valid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.env.PORT).toBe(4100);
      expect(Object.isFrozen(result.env)).toBe(true);
    }
  });

  it('splits CORS_ORIGINS into a trimmed list', () => {
    const result = parseEnv(valid);
    expect(result.ok && result.env.CORS_ORIGINS).toEqual([
      'http://localhost:5173',
      'https://app.adspherio.com',
    ]);
  });

  it('reports a missing MONGODB_URI by name without leaking values', () => {
    const { MONGODB_URI: _removed, ...rest } = valid;
    const result = parseEnv(rest);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((p) => p.startsWith('MONGODB_URI'))).toBe(true);
      expect(result.problems.join(' ')).not.toContain('localhost:5173');
    }
  });

  it('rejects a non-mongodb URI', () => {
    const result = parseEnv({ ...valid, MONGODB_URI: 'postgres://x' });
    expect(result.ok).toBe(false);
  });
});
