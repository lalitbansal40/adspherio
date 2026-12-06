import { describe, expect, it } from 'vitest';

import { TAG_VERSION } from '../src';

describe('ad tag', () => {
  it('registers a global without throwing', () => {
    expect((window as Window & { adspherio?: { version: string } }).adspherio?.version).toBe(
      TAG_VERSION,
    );
  });
});
