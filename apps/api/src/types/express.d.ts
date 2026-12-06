import 'express';

declare global {
  namespace Express {
    interface Request {
      /** Parsed and validated input, set by the `validate` middleware. */
      valid?: { body?: unknown; query?: unknown; params?: unknown };
    }
    interface Locals {
      /** Request ID (from a valid incoming X-Request-Id header, or a new UUID). */
      requestId: string;
    }
  }
}
