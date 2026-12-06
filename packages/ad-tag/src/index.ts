/**
 * Adspherio publisher ad tag.
 * Placeholder until TAG-01: must stay dependency-free and under 15 KB gzipped.
 */
export const TAG_VERSION = '0.0.0';

(function bootstrap(): void {
  try {
    const w = window as Window & { adspherio?: { version: string } };
    w.adspherio = w.adspherio ?? { version: TAG_VERSION };
  } catch {
    // Never break the publisher's page.
  }
})();
