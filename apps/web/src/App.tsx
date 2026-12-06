import { useEffect, useState } from 'react';

import { VERSION } from '@adspherio/shared';
import { formatINR, paise } from '@adspherio/shared/money';

import { webEnv } from '@/config/env';

type HealthState =
  { status: 'loading' } | { status: 'ok'; body: unknown } | { status: 'error'; message: string };

export function App() {
  const [health, setHealth] = useState<HealthState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${webEnv.VITE_API_URL}/health`, { signal: controller.signal })
      .then(async (res) => setHealth({ status: 'ok', body: (await res.json()) as unknown }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setHealth({
          status: 'error',
          message: error instanceof Error ? error.message : 'Request failed',
        });
      });
    return () => controller.abort();
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32 }}>
      <h1>Adspherio web is running</h1>
      <p>
        Shared package v{VERSION} works:{' '}
        <strong data-testid="money">{formatINR(paise(118_000))}</strong>
      </p>
      <p>API health:</p>
      <pre data-testid="health">
        {health.status === 'loading'
          ? 'loading…'
          : health.status === 'ok'
            ? JSON.stringify(health.body)
            : `error: ${health.message}`}
      </pre>
    </main>
  );
}
