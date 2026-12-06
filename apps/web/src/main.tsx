import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { ErrorScreen } from './components/ErrorScreen';
import { webEnv } from './config/env';
import { Sentry, initWebSentry } from './lib/sentry';
import { router } from './router';

// First: start error reporting (no-op when VITE_SENTRY_DSN is empty).
initWebSentry(webEnv);

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

createRoot(root).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={({ eventId }) => <ErrorScreen eventId={eventId} />}>
      <RouterProvider router={router} />
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
