import { describe, expect, expectTypeOf, it } from 'vitest';
import * as errorsApi from '../index';
import * as structuredApi from '../structured';
import type { ErrorHandlerOptions, NotFoundHandlerOptions } from '../index';
import type { HttpErrorOptions } from '../index';
import type { ValidationIssue } from '../index';
import type { StructuredErrorJSON, StructuredErrorOptions } from '../structured';

describe('Public API surface (runtime exports)', () => {
  it('exports exactly the intended runtime symbols', () => {
    const actualExports = Object.keys(errorsApi).sort();

    const expectedRuntime = [
      'HTTP_STATUS_MESSAGES',
      'HttpError',
      'NextRushError',
      'StructuredError',
      'CAUGHT_ERROR_KEY',
      'NEXTRUSH_ERROR_BRAND',
      'UNTRACEABLE_TRACE_ID',
      'safeReadNumber',
      'safeReadString',
      'getHttpStatusMessage',

      'HeaderValidationError',

      'CapabilityNotInitializedError',

      'ERROR_CODES',
      'GENERIC_ERROR_CODE',
      'VALIDATION_ERROR_CODE',
      'codeForStatus',
      'resolveErrorCode',

      'BadRequestError',
      'ConflictError',
      'ExpectationFailedError',
      'FailedDependencyError',
      'ForbiddenError',
      'GoneError',
      'ImATeapotError',
      'LengthRequiredError',
      'LockedError',
      'MethodNotAllowedError',
      'NotAcceptableError',
      'NotFoundError',
      'PayloadTooLargeError',
      'PaymentRequiredError',
      'PreconditionFailedError',
      'PreconditionRequiredError',
      'ProxyAuthRequiredError',
      'RangeNotSatisfiableError',
      'RequestHeaderFieldsTooLargeError',
      'RequestTimeoutError',
      'TooEarlyError',
      'TooManyRequestsError',
      'UnauthorizedError',
      'UnavailableForLegalReasonsError',
      'UnprocessableEntityError',
      'UnsupportedMediaTypeError',
      'UpgradeRequiredError',
      'UriTooLongError',

      'BadGatewayError',
      'GatewayTimeoutError',
      'HttpVersionNotSupportedError',
      'InsufficientStorageError',
      'InternalServerError',
      'LoopDetectedError',
      'NetworkAuthRequiredError',
      'NotExtendedError',
      'NotImplementedError',
      'ServiceUnavailableError',
      'VariantAlsoNegotiatesError',

      'InvalidEmailError',
      'InvalidUrlError',
      'LengthError',
      'PatternError',
      'RangeValidationError',
      'RequiredFieldError',
      'TypeMismatchError',
      'ValidationError',
      'formatValidationIssues',

      'badGateway',
      'badRequest',
      'conflict',
      'createError',
      'forbidden',
      'gatewayTimeout',
      'getErrorStatus',
      'getSafeErrorMessage',
      'internalError',
      'isHttpError',
      'methodNotAllowed',
      'notFound',
      'serviceUnavailable',
      'tooManyRequests',
      'unauthorized',
      'unprocessableEntity',

      'errorHandler',
      'notFoundHandler',
      'describeThrown',
      'toError',
      'unwrapErrorChain',

      'isNextRushError',
      'toErrorEnvelope',
      'toOperatorErrorRecord',
      'MAX_CORRELATION_ID_LENGTH',
      'isSafeCorrelationId',
      'readActiveRequestId',
      'readActiveTraceId',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
  });
});

describe('Public API surface (type-only exports)', () => {
  it('the type-only surface stays importable from the barrel', () => {
    type Surface = [HttpErrorOptions, ValidationIssue, ErrorHandlerOptions, NotFoundHandlerOptions];
    expectTypeOf<Surface>().not.toBeNever();
  });
});

describe('Structured subpath surface', () => {
  it('exports only the lightweight structured error helpers', () => {
    const actualExports = Object.keys(structuredApi).sort();
    const expectedRuntime = [
      'CAUGHT_ERROR_KEY',
      'NEXTRUSH_ERROR_BRAND',
      'StructuredError',
      'UNTRACEABLE_TRACE_ID',
      'describeThrown',
      'safeReadNumber',
      'safeReadString',
      'toError',
    ].sort();

    expect(actualExports).toEqual(expectedRuntime);
    type Surface = [StructuredErrorJSON, StructuredErrorOptions];
    expectTypeOf<Surface>().not.toBeNever();
  });
});
