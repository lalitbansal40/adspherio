import { describe, expect, it } from 'vitest';

import { VERSION } from '../src';

describe('shared package', () => {
  it('exports a version', () => {
    expect(VERSION).toBe('0.0.0');
  });
});
