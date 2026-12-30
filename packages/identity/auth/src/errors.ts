import {
  BadGatewayError,
  ConflictError,
  ForbiddenError,
  GatewayTimeoutError,
  HttpError,
  InternalServerError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  type ErrorSeverity,
  type HttpErrorOptions,
} from '@nextrush/errors';

export interface AuthErrorOptions {
  readonly status?: number;
  readonly code?: string;
  readonly expose?: boolean;
  readonly details?: Record<string, unknown>;
  readonly cause?: unknown;
  readonly fix?: string;
  readonly hint?: string;
  readonly severity?: ErrorSeverity;
  readonly retryable?: boolean;
  readonly docs?: string;
}

export class AuthError extends HttpError {
  constructor(message: string, options: AuthErrorOptions = {}) {
    const status = options.status ?? 401;
    super(status, message, {
      code: options.code ?? 'AUTH_INVALID_CREDENTIALS',
      expose: options.expose ?? status < 500,
      details: options.details,
      cause: options.cause,
      fix: options.fix,
      hint: options.hint,
      severity: options.severity,
      retryable: options.retryable,
      docs: options.docs,
    });
  }
}

const FACTORY_AUTH_ERRORS = new WeakSet<HttpError>();

export function isAuthError(err: unknown): err is HttpError {
  if (err instanceof AuthError) return true;
  if (!(err instanceof HttpError)) return false;
  if (err.code.startsWith('AUTH_') || err.code.startsWith('AUTHZ_')) return true;
  return FACTORY_AUTH_ERRORS.has(err) && err.status !== 404;
}

export function isPassThroughAuthError(err: unknown): err is HttpError {
  if (isAuthError(err)) return true;
  return err instanceof HttpError && FACTORY_AUTH_ERRORS.has(err);
}

function createCanonicalAuthError(
  defaultStatus: number,
  message: string,
  defaults: AuthErrorOptions,
  options?: AuthErrorOptions
): HttpError {
  const merged: AuthErrorOptions = { ...defaults, ...options };
  const status = merged.status ?? defaultStatus;
  const httpOpts: HttpErrorOptions = {
    code: merged.code,
    expose: merged.expose ?? status < 500,
    details: merged.details,
    cause: merged.cause,
    fix: merged.fix,
    hint: merged.hint,
    severity: merged.severity,
    retryable: status === 503 && merged.retryable === undefined ? true : merged.retryable,
    docs: merged.docs,
  };
  let err: HttpError;
  if (status === 401) err = new UnauthorizedError(message, httpOpts);
  else if (status === 403) err = new ForbiddenError(message, httpOpts);
  else if (status === 404) err = new NotFoundError(message, httpOpts);
  else if (status === 409) err = new ConflictError(message, httpOpts);
  else if (status === 500) err = new InternalServerError(message, httpOpts);
  else if (status === 502) err = new BadGatewayError(message, httpOpts);
  else if (status === 503) err = new ServiceUnavailableError(message, httpOpts);
  else if (status === 504) err = new GatewayTimeoutError(message, httpOpts);
  else err = new AuthError(message, { ...merged, status });
  FACTORY_AUTH_ERRORS.add(err);
  return err;
}

export function authRequiredError(
  message = 'Authentication required',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    401,
    message,
    {
      code: 'AUTH_REQUIRED',
      fix: 'Provide valid credentials (for example an Authorization header or session cookie) and retry.',
    },
    options
  );
}

export function authInvalidCredentialsError(
  message = 'Invalid or expired credentials',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    401,
    message,
    {
      code: 'AUTH_INVALID_CREDENTIALS',
      fix: 'Refresh or re-issue valid credentials and retry the request.',
    },
    options
  );
}

export function authStateMutationError(
  message = 'Refusing to overwrite an existing auth context without { replace: true }',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTH_STATE_MUTATION_ERROR',
      expose: true,
      fix: 'Pass { replace: true } to setAuth() only from canonical authority resolution, or remove duplicate authenticate middleware.',
    },
    options
  );
}

export function authProviderFailedError(
  message = 'Authentication provider failed unexpectedly',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTH_PROVIDER_FAILED',
      expose: false,
      fix: 'Inspect the underlying cause in server logs and ensure the auth provider returns an AuthResolution.',
    },
    options
  );
}

export function authImpersonationExpiredError(
  message = 'Impersonation session is missing a valid expiry or has expired',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    401,
    message,
    {
      code: 'AUTH_IMPERSONATION_EXPIRED',
      fix: 'Start a new impersonation session with a finite future UTC epoch expiresAt timestamp.',
    },
    options
  );
}

export function authImpersonationInvalidError(
  message = 'Impersonation context is invalid',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    401,
    message,
    {
      code: 'AUTH_IMPERSONATION_INVALID',
      fix: 'Provide a non-empty actorId, a non-empty reason, and a finite future expiresAt epoch.',
    },
    options
  );
}

export function authImpersonationNestedError(
  message = 'Nested impersonation is forbidden',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    403,
    message,
    {
      code: 'AUTH_IMPERSONATION_NESTED',
      fix: 'End the active impersonation session before starting a new one.',
    },
    options
  );
}

export function authImpersonationForbiddenError(
  message = 'Action is not permitted while impersonating',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    403,
    message,
    {
      code: 'AUTH_IMPERSONATION_FORBIDDEN',
      fix: 'Perform this action directly as the principal or explicitly allow it in impersonation.allowedActions.',
    },
    options
  );
}

export function authScopeDeniedError(
  message = 'Access denied for the requested tenant or scope',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    403,
    message,
    {
      code: 'AUTHZ_SCOPE_DENIED',
      fix: 'Verify active membership and match requested tenant/branch identifiers to the canonical scope.',
    },
    options
  );
}

export function authzDeniedError(
  message = 'Access denied',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    403,
    message,
    {
      code: 'AUTHZ_DENIED',
      fix: 'Grant the required role, permission, or policy access before retrying.',
    },
    options
  );
}

export function authzEvaluatorTimeoutError(
  timeoutMs: number,
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    503,
    `Authorization evaluator timed out after ${String(timeoutMs)}ms`,
    {
      code: 'AUTHZ_EVALUATOR_TIMEOUT',
      expose: true,
      retryable: true,
      fix: 'Reduce policy evaluator latency, respect the provided AbortSignal, or raise timeoutMs intentionally.',
    },
    options
  );
}

export function authzEvaluationFailedError(
  message = 'Authorization evaluation failed unexpectedly',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTHZ_EVALUATION_FAILED',
      expose: false,
      fix: 'Fix the throwing policy evaluator or return { allow: false, reasonCode } for expected denials.',
    },
    options
  );
}

export function authAuthorityFailedError(
  message = 'Authority resolution failed unexpectedly',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTHZ_AUTHORITY_FAILED',
      expose: false,
      fix: 'Inspect the underlying cause in server logs and ensure the authority resolver returns an AuthorityResolution.',
    },
    options
  );
}

export function authMaskedNotFoundError(): NotFoundError {
  const err = new NotFoundError('Not Found', {
    code: 'NOT_FOUND',
    expose: true,
  });
  FACTORY_AUTH_ERRORS.add(err);
  return err;
}

export function authzConstraintInvalidError(
  message = 'Invalid scope constraint',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    403,
    message,
    {
      code: 'AUTHZ_CONSTRAINT_INVALID',
      expose: true,
      fix: 'Ensure every ScopeConstraint uses an allowlisted field and operator and does not override tenantId.',
    },
    options
  );
}

export function authzAuditRequiredError(
  message = 'mandatoryAudit is enabled but no onDecision audit hook was provided',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTHZ_AUDIT_REQUIRED',
      expose: true,
      fix: 'Provide an onDecision callback or set mandatoryAudit: false.',
    },
    options
  );
}

export function authzAuditFailedError(
  message = 'Mandatory authorization audit hook failed',
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTHZ_AUDIT_FAILED',
      expose: false,
      fix: 'Restore the audit sink or handle transient delivery errors inside onDecision.',
    },
    options
  );
}

export function authConfigError(
  message: string,
  options?: AuthErrorOptions
): HttpError {
  return createCanonicalAuthError(
    500,
    message,
    {
      code: 'AUTH_CONFIG_INVALID',
      expose: true,
      fix: 'Correct the @nextrush/auth configuration passed at startup.',
    },
    options
  );
}
