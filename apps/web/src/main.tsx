import './styles/globals.css';

import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { ErrorScreen } from './components/ErrorScreen';
import { webEnv } from './config/env';
import { QueryDevtools } from './lib/QueryDevtools';
import { createQueryClient } from './lib/queryClient';
import { Sentry, initWebSentry } from './lib/sentry';
import { router } from './router';

// First: start error reporting (no-op when VITE_SENTRY_DSN is empty).
initWebSentry(webEnv);

const queryClient = createQueryClient();

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

createRoot(root).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={({ eventId }) => <ErrorScreen eventId={eventId} />}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <QueryDevtools />
      </QueryClientProvider>
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
