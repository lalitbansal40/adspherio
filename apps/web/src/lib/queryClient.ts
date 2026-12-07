import { QueryClient } from '@tanstack/react-query';

/** Error with an HTTP status, so retry rules can tell client errors from server errors. */
export interface HttpStatusError {
  status?: number;
}

const MAX_RETRIES = 2;

/**
 * Retry rule: never retry 4xx (the request itself is wrong: validation, auth, not found), but
 * retry network errors, 408, 429 and 5xx up to 2 times.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES) return false;
  const status = (error as HttpStatusError | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return status === 408 || status === 429;
  }
  return true;
}

/** One QueryClient for the app (UI-02 adds the API client and error toasts on top). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
      },
      mutations: {
        // Never repeat writes automatically (a payment or approval must not run twice).
        retry: false,
      },
    },
  });
}
