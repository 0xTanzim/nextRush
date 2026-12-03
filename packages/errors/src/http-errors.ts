/**
 * @nextrush/errors - HTTP Error Classes
 *
 * Standard HTTP error classes for common status codes.
 *
 * @packageDocumentation
 */

import { HttpError } from './base';

/**
 * Options for creating HTTP errors
 */
export interface HttpErrorOptions {
  code?: string;
  expose?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
  /** Correlation/request identifier (audit E-5). */
  requestId?: string;
  /** Distributed-trace identifier (audit E-5). */
  traceId?: string;
  /** ISO-8601 creation timestamp (audit E-5). */
  timestamp?: string;
}

// =============================================================================
// 4xx Client Errors
// =============================================================================

/**
 * 400 Bad Request - Invalid syntax or malformed request
 */
export class BadRequestError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(400, message, options);
  }
}

/**
 * 401 Unauthorized - Authentication required
 */
export class UnauthorizedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(401, message, options);
  }
}

/**
 * 402 Payment Required - Payment needed
 */
export class PaymentRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(402, message, options);
  }
}

/**
 * 403 Forbidden - Access denied
 */
export class ForbiddenError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(403, message, options);
  }
}

/**
 * 404 Not Found - Resource not found
 */
export class NotFoundError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(404, message, options);
  }
}

/**
 * 405 Method Not Allowed - HTTP method not supported
 */
export class MethodNotAllowedError extends HttpError {
  readonly allowedMethods: string[];

  constructor(
    allowedMethods: string[] = [],
    message?: string,
    options: HttpErrorOptions = {}
  ) {
    super(405, message, {
      details: { allowedMethods },
      ...options,
    });
    this.allowedMethods = allowedMethods;
  }
}

/**
 * 406 Not Acceptable - Cannot produce acceptable response
 */
export class NotAcceptableError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(406, message, options);
  }
}

/**
 * 407 Proxy Authentication Required
 */
export class ProxyAuthRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(407, message, options);
  }
}

/**
 * 408 Request Timeout - Client took too long
 */
export class RequestTimeoutError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(408, message, options);
  }
}

/**
 * 409 Conflict - Request conflicts with current state
 */
export class ConflictError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(409, message, options);
  }
}

/**
 * 410 Gone - Resource permanently deleted
 */
export class GoneError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(410, message, options);
  }
}

/**
 * 411 Length Required - Content-Length header required
 */
export class LengthRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(411, message, options);
  }
}

/**
 * 412 Precondition Failed - Precondition in headers not met
 */
export class PreconditionFailedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(412, message, options);
  }
}

/**
 * 413 Payload Too Large - Request body too large
 */
export class PayloadTooLargeError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(413, message, options);
  }
}

/**
 * 414 URI Too Long - Request URI too long
 */
export class UriTooLongError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(414, message, options);
  }
}

/**
 * 415 Unsupported Media Type - Content type not supported
 */
export class UnsupportedMediaTypeError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(415, message, options);
  }
}

/**
 * 416 Range Not Satisfiable - Cannot satisfy Range header
 */
export class RangeNotSatisfiableError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(416, message, options);
  }
}

/**
 * 417 Expectation Failed - Cannot meet Expect header
 */
export class ExpectationFailedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(417, message, options);
  }
}

/**
 * 418 I'm a Teapot - RFC 2324
 */
export class ImATeapotError extends HttpError {
  constructor(message = "I'm a teapot", options?: HttpErrorOptions) {
    super(418, message, options);
  }
}

/**
 * 422 Unprocessable Entity - Semantic errors
 */
export class UnprocessableEntityError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(422, message, options);
  }
}

/**
 * 423 Locked - Resource is locked
 */
export class LockedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(423, message, options);
  }
}

/**
 * 424 Failed Dependency - Dependent request failed
 */
export class FailedDependencyError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(424, message, options);
  }
}

/**
 * 425 Too Early - Request replayed too early
 */
export class TooEarlyError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(425, message, options);
  }
}

/**
 * 426 Upgrade Required - Client should upgrade protocol
 */
export class UpgradeRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(426, message, options);
  }
}

/**
 * 428 Precondition Required - Origin server requires conditional request
 */
export class PreconditionRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(428, message, options);
  }
}

/**
 * 429 Too Many Requests - Rate limit exceeded
 */
export class TooManyRequestsError extends HttpError {
  readonly retryAfter?: number;

  constructor(
    message?: string,
    options: HttpErrorOptions & { retryAfter?: number } = {}
  ) {
    super(429, message, {
      details: options.retryAfter ? { retryAfter: options.retryAfter } : undefined,
      ...options,
    });
    this.retryAfter = options.retryAfter;
  }
}

/**
 * 431 Request Header Fields Too Large
 */
export class RequestHeaderFieldsTooLargeError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(431, message, options);
  }
}

/**
 * 451 Unavailable For Legal Reasons
 */
export class UnavailableForLegalReasonsError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(451, message, options);
  }
}

// =============================================================================
// 5xx Server Errors
// =============================================================================

/**
 * 500 Internal Server Error - Generic server error
 */
export class InternalServerError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(500, message, options);
  }
}

/**
 * 501 Not Implemented - Feature not implemented
 */
export class NotImplementedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(501, message, options);
  }
}

/**
 * 502 Bad Gateway - Invalid upstream response
 */
export class BadGatewayError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(502, message, options);
  }
}

/**
 * 503 Service Unavailable - Server temporarily unavailable
 */
export class ServiceUnavailableError extends HttpError {
  readonly retryAfter?: number;

  constructor(
    message?: string,
    options: HttpErrorOptions & { retryAfter?: number } = {}
  ) {
    super(503, message, options);
    this.retryAfter = options.retryAfter;
  }
}

/**
 * 504 Gateway Timeout - Upstream timeout
 */
export class GatewayTimeoutError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(504, message, options);
  }
}

/**
 * 505 HTTP Version Not Supported
 */
export class HttpVersionNotSupportedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(505, message, options);
  }
}

/**
 * 506 Variant Also Negotiates
 */
export class VariantAlsoNegotiatesError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(506, message, options);
  }
}

/**
 * 507 Insufficient Storage
 */
export class InsufficientStorageError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(507, message, options);
  }
}

/**
 * 508 Loop Detected
 */
export class LoopDetectedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(508, message, options);
  }
}

/**
 * 510 Not Extended
 */
export class NotExtendedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(510, message, options);
  }
}

/**
 * 511 Network Authentication Required
 */
export class NetworkAuthRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(511, message, options);
  }
}
