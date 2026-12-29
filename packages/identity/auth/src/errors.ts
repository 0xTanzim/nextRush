import { NextRushError, type ErrorSeverity } from '@nextrush/errors';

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

export class AuthError extends NextRushError {
  constructor(message: string, options: AuthErrorOptions = {}) {
    const status = options.status ?? 401;
    super(message, {
      status,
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

export function authRequiredError(message = 'Authentication required', options?: AuthErrorOptions): AuthError {
  return new AuthError(message, {
    status: 401,
    code: 'AUTH_REQUIRED',
    fix: 'Provide valid credentials (for example an Authorization header or session cookie) and retry.',
    ...options,
  });
}

export function authInvalidCredentialsError(
  message = 'Invalid or expired credentials',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 401,
    code: 'AUTH_INVALID_CREDENTIALS',
    fix: 'Refresh or re-issue valid credentials and retry the request.',
    ...options,
  });
}

export function authStateMutationError(
  message = 'Refusing to overwrite an existing auth context without { replace: true }',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTH_STATE_MUTATION_ERROR',
    expose: true,
    fix: 'Pass { replace: true } to setAuth() only from canonical authority resolution, or remove duplicate authenticate middleware.',
    ...options,
  });
}

export function authProviderFailedError(
  message = 'Authentication provider failed unexpectedly',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTH_PROVIDER_FAILED',
    expose: false,
    fix: 'Inspect the underlying cause in server logs and ensure the auth provider returns an AuthResolution.',
    ...options,
  });
}

export function authImpersonationExpiredError(
  message = 'Impersonation session is missing a valid expiry or has expired',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 401,
    code: 'AUTH_IMPERSONATION_EXPIRED',
    fix: 'Start a new impersonation session with a finite future UTC epoch expiresAt timestamp.',
    ...options,
  });
}

export function authImpersonationInvalidError(
  message = 'Impersonation context is invalid',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 401,
    code: 'AUTH_IMPERSONATION_INVALID',
    fix: 'Provide a non-empty actorId, a non-empty reason, and a finite future expiresAt epoch.',
    ...options,
  });
}

export function authImpersonationNestedError(
  message = 'Nested impersonation is forbidden',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 403,
    code: 'AUTH_IMPERSONATION_NESTED',
    fix: 'End the active impersonation session before starting a new one.',
    ...options,
  });
}

export function authImpersonationForbiddenError(
  message = 'Action is not permitted while impersonating',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 403,
    code: 'AUTH_IMPERSONATION_FORBIDDEN',
    fix: 'Perform this action directly as the principal or explicitly allow it in impersonation.allowedActions.',
    ...options,
  });
}

export function authScopeDeniedError(
  message = 'Access denied for the requested tenant or scope',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 403,
    code: 'AUTHZ_SCOPE_DENIED',
    fix: 'Verify active membership and match requested tenant/branch identifiers to the canonical scope.',
    ...options,
  });
}

export function authzDeniedError(
  message = 'Access denied',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 403,
    code: 'AUTHZ_DENIED',
    fix: 'Grant the required role, permission, or policy access before retrying.',
    ...options,
  });
}

export function authzEvaluatorTimeoutError(
  timeoutMs: number,
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(`Authorization evaluator timed out after ${String(timeoutMs)}ms`, {
    status: 503,
    code: 'AUTHZ_EVALUATOR_TIMEOUT',
    expose: true,
    retryable: true,
    fix: 'Reduce policy evaluator latency, respect the provided AbortSignal, or raise timeoutMs intentionally.',
    ...options,
  });
}

export function authzEvaluationFailedError(
  message = 'Authorization evaluation failed unexpectedly',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTHZ_EVALUATION_FAILED',
    expose: false,
    fix: 'Fix the throwing policy evaluator or return { allow: false, reasonCode } for expected denials.',
    ...options,
  });
}

export function authAuthorityFailedError(
  message = 'Authority resolution failed unexpectedly',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTHZ_AUTHORITY_FAILED',
    expose: false,
    fix: 'Inspect the underlying cause in server logs and ensure the authority resolver returns an AuthorityResolution.',
    ...options,
  });
}

export function authMaskedNotFoundError(): AuthError {
  return new AuthError('Not Found', {
    status: 404,
    code: 'NOT_FOUND',
    expose: true,
  });
}

export function authzConstraintInvalidError(
  message = 'Invalid scope constraint',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 403,
    code: 'AUTHZ_CONSTRAINT_INVALID',
    expose: true,
    fix: 'Ensure every ScopeConstraint uses an allowlisted field and operator and does not override tenantId.',
    ...options,
  });
}

export function authzAuditRequiredError(
  message = 'mandatoryAudit is enabled but no onDecision audit hook was provided',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTHZ_AUDIT_REQUIRED',
    expose: true,
    fix: 'Provide an onDecision callback or set mandatoryAudit: false.',
    ...options,
  });
}

export function authzAuditFailedError(
  message = 'Mandatory authorization audit hook failed',
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTHZ_AUDIT_FAILED',
    expose: false,
    fix: 'Restore the audit sink or handle transient delivery errors inside onDecision.',
    ...options,
  });
}

export function authConfigError(
  message: string,
  options?: AuthErrorOptions
): AuthError {
  return new AuthError(message, {
    status: 500,
    code: 'AUTH_CONFIG_INVALID',
    expose: true,
    fix: 'Correct the @nextrush/auth configuration passed at startup.',
    ...options,
  });
}
