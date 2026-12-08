// Must stay first: other modules parse with Zod while they load.
import './lib/zodConfig';
import './styles/globals.css';

import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import { ErrorScreen } from './components/ErrorScreen';
import { TooltipProvider } from './components/ui/menu';
import { Toaster } from './components/ui/toaster';
import { webEnv } from './config/env';
import { captureAttribution } from './lib/attribution';
import { QueryDevtools } from './lib/QueryDevtools';
import { queryClient } from './lib/queryClient';
import { Sentry, initWebSentry } from './lib/sentry';
import { router } from './router';

// First: start error reporting (no-op when VITE_SENTRY_DSN is empty).
initWebSentry(webEnv);
// Keep the website's UTM tags from the first page (plan 08).
captureAttribution();

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

createRoot(root).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={({ eventId }) => <ErrorScreen eventId={eventId} />}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
        <QueryDevtools />
      </QueryClientProvider>
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
