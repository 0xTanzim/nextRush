import { HttpError, type ErrorSeverity } from './base';

export interface HttpErrorOptions {
  code?: string;
  expose?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
  requestId?: string;
  traceId?: string;
  timestamp?: string;
  fix?: string;
  hint?: string;
  severity?: ErrorSeverity;
  retryable?: boolean;
  docs?: string;
}

export class BadRequestError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(400, message, options);
  }
}

export class UnauthorizedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(401, message, options);
  }
}

export class PaymentRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(402, message, options);
  }
}

export class ForbiddenError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(403, message, options);
  }
}

export class NotFoundError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(404, message, options);
  }
}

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

export class NotAcceptableError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(406, message, options);
  }
}

export class ProxyAuthRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(407, message, options);
  }
}

export class RequestTimeoutError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(408, message, options);
  }
}

export class ConflictError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(409, message, options);
  }
}

export class GoneError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(410, message, options);
  }
}

export class LengthRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(411, message, options);
  }
}

export class PreconditionFailedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(412, message, options);
  }
}

export class PayloadTooLargeError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(413, message, options);
  }
}

export class UriTooLongError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(414, message, options);
  }
}

export class UnsupportedMediaTypeError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(415, message, options);
  }
}

export class RangeNotSatisfiableError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(416, message, options);
  }
}

export class ExpectationFailedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(417, message, options);
  }
}

export class ImATeapotError extends HttpError {
  constructor(message = "I'm a teapot", options?: HttpErrorOptions) {
    super(418, message, options);
  }
}

export class UnprocessableEntityError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(422, message, options);
  }
}

export class LockedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(423, message, options);
  }
}

export class FailedDependencyError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(424, message, options);
  }
}

export class TooEarlyError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(425, message, options);
  }
}

export class UpgradeRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(426, message, options);
  }
}

export class PreconditionRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(428, message, options);
  }
}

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

export class RequestHeaderFieldsTooLargeError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(431, message, options);
  }
}

export class UnavailableForLegalReasonsError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(451, message, options);
  }
}

export class InternalServerError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(500, message, options);
  }
}

export class NotImplementedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(501, message, options);
  }
}

export class BadGatewayError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(502, message, options);
  }
}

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

export class GatewayTimeoutError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(504, message, options);
  }
}

export class HttpVersionNotSupportedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(505, message, options);
  }
}

export class VariantAlsoNegotiatesError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(506, message, options);
  }
}

export class InsufficientStorageError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(507, message, options);
  }
}

export class LoopDetectedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(508, message, options);
  }
}

export class NotExtendedError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(510, message, options);
  }
}

export class NetworkAuthRequiredError extends HttpError {
  constructor(message?: string, options?: HttpErrorOptions) {
    super(511, message, options);
  }
}
