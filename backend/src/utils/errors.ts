/**
 * Typed, application-level errors. Thrown by services, caught by the central
 * error handler, and converted to safe, consistent JSON responses. Internal
 * detail is kept out of client responses in production.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(msg = 'Bad request', code = 'BAD_REQUEST', details?: unknown) {
    return new AppError(msg, 400, code, details);
  }
  static unauthorized(msg = 'Unauthorized', code = 'UNAUTHORIZED') {
    return new AppError(msg, 401, code);
  }
  static forbidden(msg = 'Forbidden', code = 'FORBIDDEN') {
    return new AppError(msg, 403, code);
  }
  static notFound(msg = 'Not found', code = 'NOT_FOUND') {
    return new AppError(msg, 404, code);
  }
  static conflict(msg = 'Conflict', code = 'CONFLICT') {
    return new AppError(msg, 409, code);
  }
  static tooManyRequests(msg = 'Too many requests', code = 'RATE_LIMITED') {
    return new AppError(msg, 429, code);
  }
  static unprocessable(msg = 'Unprocessable entity', code = 'UNPROCESSABLE', details?: unknown) {
    return new AppError(msg, 422, code, details);
  }
  static serviceUnavailable(msg = 'Service unavailable', code = 'SERVICE_UNAVAILABLE', details?: unknown) {
    return new AppError(msg, 503, code, details);
  }
}

/** A safe, uniform envelope for API responses. */
export interface ApiSuccess<T> {
  success: true;
  data: T;
}
export interface ApiFailure {
  success: false;
  error: { code: string; message: string };
}
