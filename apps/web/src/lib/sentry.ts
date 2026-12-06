import * as Sentry from '@sentry/react';

import type { WebEnv } from '@/config/env';

type Scrubbable = Pick<Sentry.Event, 'request' | 'user'>;

/** Removes cookies, bodies and query strings; keeps only the user id. */
export function scrubEvent<T extends Scrubbable>(event: T): T {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
  }
  if (event.user) event.user = event.user.id === undefined ? {} : { id: event.user.id };
  return event;
}

/** Starts browser error reporting when VITE_SENTRY_DSN is set. Returns true when on. */
export function initWebSentry(env: WebEnv): boolean {
  if (!env.VITE_SENTRY_DSN) return false;
  Sentry.init({
    dsn: env.VITE_SENTRY_DSN,
    environment: env.VITE_APP_ENV,
    ...(env.VITE_GIT_SHA ? { release: env.VITE_GIT_SHA } : {}),
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
    // Trace headers only to our own API.
    tracePropagationTargets: env.VITE_API_URL ? [env.VITE_API_URL] : [/^\//],
    beforeSend: (event) => scrubEvent(event),
  });
  Sentry.setTag('service', 'web');
  return true;
}

export { Sentry };
