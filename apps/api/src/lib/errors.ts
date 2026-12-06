import { ERROR_HTTP_STATUS, ErrorCode, type FieldError } from '@adspherio/shared';

/** An expected error with a stable code. The HTTP status comes from the code. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: FieldError[] | undefined;

  constructor(code: ErrorCode, message: string, details?: FieldError[]) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_HTTP_STATUS[code];
    this.details = details;
  }
}

export const badRequest = (message = 'Invalid request', details?: FieldError[]) =>
  new AppError(ErrorCode.ValidationError, message, details);
export const unauthorized = (message = 'Please log in') =>
  new AppError(ErrorCode.Unauthorized, message);
export const forbidden = (message = 'You do not have access to this') =>
  new AppError(ErrorCode.Forbidden, message);
export const notFound = (message = 'Not found') => new AppError(ErrorCode.NotFound, message);
export const conflict = (message = 'Already exists') => new AppError(ErrorCode.Conflict, message);
export const payloadTooLarge = (message = 'Request is too large') =>
  new AppError(ErrorCode.PayloadTooLarge, message);
export const rateLimited = (message = 'Too many requests, please try again later') =>
  new AppError(ErrorCode.RateLimited, message);
export const internal = (message = 'Something went wrong') =>
  new AppError(ErrorCode.InternalError, message);
export const serviceUnavailable = (message = 'Service is temporarily unavailable') =>
  new AppError(ErrorCode.ServiceUnavailable, message);
