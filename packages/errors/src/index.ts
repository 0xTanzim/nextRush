export {
  HTTP_STATUS_MESSAGES,
  HttpError,
  NextRushError,
  getHttpStatusMessage,
  type ErrorSeverity,
} from './base';

export {
  CAUGHT_ERROR_KEY,
  NEXTRUSH_ERROR_BRAND,
  StructuredError,
  UNTRACEABLE_TRACE_ID,
  safeReadNumber,
  safeReadString,
  type StructuredErrorJSON,
  type StructuredErrorOptions,
} from './structured';

export { describeThrown, toError, unwrapErrorChain, type ErrorChainEntry } from './coerce';

export {
  isNextRushError,
  toErrorEnvelope,
  type ErrorEnvelopeOptions,
} from './envelope';

export { toOperatorErrorRecord, type OperatorErrorContext } from './operator';

export {
  MAX_CORRELATION_ID_LENGTH,
  isSafeCorrelationId,
  readActiveRequestId,
  readActiveTraceId,
} from './trace-context';

export { CapabilityNotInitializedError } from './capability';

export { HeaderValidationError } from './header-validation';

export {
  ERROR_CODES,
  GENERIC_ERROR_CODE,
  VALIDATION_ERROR_CODE,
  codeForStatus,
  resolveErrorCode,
} from './codes';

export {
  BadRequestError,
  ConflictError,
  ExpectationFailedError,
  FailedDependencyError,
  ForbiddenError,
  GoneError,
  ImATeapotError,
  LengthRequiredError,
  LockedError,
  MethodNotAllowedError,
  NotAcceptableError,
  NotFoundError,
  PayloadTooLargeError,
  PaymentRequiredError,
  PreconditionFailedError,
  PreconditionRequiredError,
  ProxyAuthRequiredError,
  RangeNotSatisfiableError,
  RequestHeaderFieldsTooLargeError,
  RequestTimeoutError,
  TooEarlyError,
  TooManyRequestsError,
  UnauthorizedError,
  UnavailableForLegalReasonsError,
  UnprocessableEntityError,
  UnsupportedMediaTypeError,
  UpgradeRequiredError,
  UriTooLongError,
  type HttpErrorOptions,
} from './http-errors';

export {
  BadGatewayError,
  GatewayTimeoutError,
  HttpVersionNotSupportedError,
  InsufficientStorageError,
  InternalServerError,
  LoopDetectedError,
  NetworkAuthRequiredError,
  NotExtendedError,
  NotImplementedError,
  ServiceUnavailableError,
  VariantAlsoNegotiatesError,
} from './http-errors';

export {
  InvalidEmailError,
  InvalidUrlError,
  LengthError,
  PatternError,
  RangeValidationError,
  RequiredFieldError,
  TypeMismatchError,
  ValidationError,
  formatValidationIssues,
  type ValidationIssue,
} from './validation';

export {
  badGateway,
  badRequest,
  conflict,
  createError,
  forbidden,
  gatewayTimeout,
  getErrorStatus,
  getSafeErrorMessage,
  internalError,
  isHttpError,
  methodNotAllowed,
  notFound,
  serviceUnavailable,
  tooManyRequests,
  unauthorized,
  unprocessableEntity,
} from './factory';

export {
  errorHandler,
  notFoundHandler,
  type ErrorHandlerOptions,
  type NotFoundHandlerOptions,
} from './middleware';
