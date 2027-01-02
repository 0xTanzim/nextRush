import { NextRushError, NotFoundError, isNextRushError } from '@nextrush/errors';
import type { TenantErrorCode } from './types.js';

export const TENANT_ERROR_CODES: readonly TenantErrorCode[] = /* @__PURE__ */ Object.freeze([
  'TENANT_ADMISSION_FAILED',
  'TENANT_AUTH_MISMATCH',
  'TENANT_CACHE_FAILED',
  'TENANT_CLS_NOT_ACTIVE',
  'TENANT_CONFIG_INVALID',
  'TENANT_ERROR',
  'TENANT_IMMUTABLE',
  'TENANT_INVALID_IDENTIFIER',
  'TENANT_INVALID_RECORD',
  'TENANT_NOT_FOUND',
  'TENANT_NOT_MOUNTED',
  'TENANT_POOL_CLOSED',
  'TENANT_POOL_OVERLOADED',
  'TENANT_POOL_TIMEOUT',
  'TENANT_REQUEST_ABORTED',
  'TENANT_RESOLVER_FAILED',
  'TENANT_RESOLVER_OVERLOADED',
  'TENANT_RESOLVER_STALE_ABANDONED',
  'TENANT_RESOLVER_TIMEOUT',
  'TENANT_SCOPE_MOVED',
  'TENANT_STALE',
  'TENANT_STATE_CONFLICT',
  'TENANT_TOKEN_INVALID',
  'TENANT_WRONG_CELL',
  'TENANT_WRONG_REGION',
]);

export interface TenantErrorOptions {
  readonly status?: number;
  readonly code?: string;
  readonly expose?: boolean;
  readonly fix?: string;
  readonly hint?: string;
  readonly cause?: unknown;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
}

export class TenantError extends NextRushError {
  constructor(message: string, options: TenantErrorOptions = {}) {
    const status = options.status ?? 400;
    super(message, {
      status,
      code: options.code ?? 'TENANT_ERROR',
      expose: options.expose ?? status < 500,
      fix: options.fix,
      hint: options.hint,
      cause: options.cause,
      retryable: options.retryable,
      details: options.details,
    });
    this.name = 'TenantError';
  }
}

export function isTenantError(value: unknown): value is TenantError {
  if (value instanceof TenantError) return true;
  // instanceof fails across duplicate package copies; the NextRush brand plus name and code does not.
  return (
    isNextRushError(value) &&
    value.name === 'TenantError' &&
    typeof value.code === 'string' &&
    value.code.length > 0 &&
    typeof value.status === 'number'
  );
}

function internal(
  status: number,
  code: string,
  message: string,
  fix: string,
  extra: { readonly cause?: unknown; readonly retryable?: boolean } = {}
): TenantError {
  return new TenantError(message, {
    status,
    code,
    expose: false,
    fix,
    cause: extra.cause,
    retryable: extra.retryable ?? false,
  });
}

export function configError(message: string, fix = 'Correct the @nextrush/tenancy configuration.'): TenantError {
  return internal(500, 'TENANT_CONFIG_INVALID', message, fix);
}

export function invalidIdError(message = 'Invalid tenant identifier'): TenantError {
  return new TenantError(message, {
    status: 400,
    code: 'TENANT_INVALID_IDENTIFIER',
    expose: true,
    fix: 'Send a well-formed tenant identifier.',
  });
}

export function invalidRecordError(message: string, cause?: unknown): TenantError {
  return internal(
    500,
    'TENANT_INVALID_RECORD',
    message,
    'Make resolve() return a valid TenantLookupResult whose data matches schema and contains only pure JSON values.',
    { cause }
  );
}

export function maskedNotFoundError(): NotFoundError {
  return new NotFoundError('Not Found', { expose: true });
}

export function denialError(status: number, code: string, message: string): TenantError {
  return new TenantError(message, { status, code, expose: true });
}

export function resolverFailedError(cause: unknown): TenantError {
  return internal(
    503,
    'TENANT_RESOLVER_FAILED',
    'Tenant resolver threw an unexpected error',
    'Inspect the cause and return tenantNotFound() or tenantDenied(code) for expected outcomes.',
    { cause, retryable: true }
  );
}

export function resolverTimeoutError(timeoutMs: number): TenantError {
  return internal(
    503,
    'TENANT_RESOLVER_TIMEOUT',
    `Tenant resolution timed out after ${String(timeoutMs)}ms`,
    'Honor the AbortSignal in resolve(), bound cache store reads and admit(), or raise limits.timeoutMs.',
    { retryable: true }
  );
}

export function staleAbandonedError(): TenantError {
  return internal(
    503,
    'TENANT_RESOLVER_STALE_ABANDONED',
    'Tenant resolver remained unsettled after timeout or abort; concurrency slot remains held until settlement',
    'Propagate signal to database and HTTP drivers so abandoned lookups terminate promptly.',
    { retryable: true }
  );
}

export function overloadedError(maxInFlight: number): TenantError {
  return internal(
    503,
    'TENANT_RESOLVER_OVERLOADED',
    `More than ${String(maxInFlight)} tenant lookups are in flight`,
    'Enable cache.negativeTtlMs, rate limit upstream, or raise limits.maxInFlight.',
    { retryable: true }
  );
}

export function cacheFailedError(cause: unknown): TenantError {
  return internal(
    503,
    'TENANT_CACHE_FAILED',
    'Tenant cache store failed',
    'Restore the cache store or use onStoreError: "bypass-to-resolve" on cacheStore().',
    { cause, retryable: true }
  );
}

export function staleTenantError(tenantId: string, minVersion: number, actualVersion: number | undefined): TenantError {
  return internal(
    503,
    'TENANT_STALE',
    `Tenant "${tenantId}" version ${String(actualVersion ?? 'none')} is older than required version ${String(minVersion)}`,
    'Invalidate stale caches or retry once replication catches up.',
    { retryable: true }
  );
}

export function scopeMovedError(tenantId: string): TenantError {
  return internal(
    409,
    'TENANT_SCOPE_MOVED',
    `Requested scope path no longer matches canonical hierarchy for tenant "${tenantId}"`,
    'Re-enqueue the job with the updated scope path.'
  );
}

export function wrongRegionError(region: string | undefined): TenantError {
  return new TenantError(`Tenant is pinned to region "${region ?? 'unknown'}"`, {
    status: 421,
    code: 'TENANT_WRONG_REGION',
    expose: true,
    fix: 'Route the request to a deployment serving the tenant region.',
  });
}

export function wrongCellError(cell: string | undefined): TenantError {
  return new TenantError(`Tenant is pinned to cell "${cell ?? 'unknown'}"`, {
    status: 421,
    code: 'TENANT_WRONG_CELL',
    expose: true,
    fix: 'Route the request to a deployment serving the tenant cell.',
  });
}

export function tokenInvalidError(message = 'Invalid tenant propagation token'): TenantError {
  return new TenantError(message, {
    status: 401,
    code: 'TENANT_TOKEN_INVALID',
    expose: true,
    fix: 'Send a valid, unexpired, audience-matched tenant propagation token.',
  });
}

export function abortedError(cause: unknown): TenantError {
  return internal(
    499,
    'TENANT_REQUEST_ABORTED',
    'Tenant resolution was aborted by the caller',
    'Retry from the caller if still needed.',
    { cause }
  );
}

export function admissionFailedError(cause?: unknown): TenantError {
  return internal(
    500,
    'TENANT_ADMISSION_FAILED',
    'Tenant admission hook failed',
    'Make admit() return true or tenantDenied(code, httpStatus) with httpStatus 403, 404, 423, or 503.',
    { cause }
  );
}

export function notMountedError(): TenantError {
  return internal(
    500,
    'TENANT_NOT_MOUNTED',
    'No tenant middleware from this tenancy ran for this request',
    'Mount tenancy.middleware() (or tenancy.Guard) before this handler or narrow() stage.'
  );
}

export function stateConflictError(cause?: unknown): TenantError {
  return internal(
    500,
    'TENANT_STATE_CONFLICT',
    'Cannot update tenant state on this request',
    'Mount one tenancy instance per request and run narrow() before auth/DI reads the tenant.',
    { cause }
  );
}

export function refConflictError(): TenantError {
  return internal(
    500,
    'TENANT_STATE_CONFLICT',
    'Re-entering this tenancy selected a different tenant reference',
    'Mount root middleware once globally and use narrow() for route-level scope parameters.'
  );
}

export function immutableError(): TenantError {
  return internal(
    500,
    'TENANT_IMMUTABLE',
    'Tenant data is immutable',
    'Copy the value before changing it.'
  );
}

export function clsInactiveError(): TenantError {
  return internal(
    500,
    'TENANT_CLS_NOT_ACTIVE',
    'No active tenant CLS scope',
    'Mount tenantClsMiddleware(store) with app.use(), or wrap background work in store.run(tenant, fn).'
  );
}

export function poolClosedError(): TenantError {
  return internal(
    503,
    'TENANT_POOL_CLOSED',
    'Tenant resource pool is closed',
    'Do not call use() after close() has started.',
    { retryable: false }
  );
}

export function poolOverloadedError(maxLiveEntries: number): TenantError {
  return internal(
    503,
    'TENANT_POOL_OVERLOADED',
    `Tenant resource pool reached maxLiveEntries (${String(maxLiveEntries)})`,
    'Raise maxLiveEntries or share pools across tenants using a coarser composite key.',
    { retryable: true }
  );
}

export function poolTimeoutError(stage: 'create' | 'dispose', key: string, timeoutMs: number): TenantError {
  return internal(
    503,
    'TENANT_POOL_TIMEOUT',
    `Tenant resource pool ${stage} timed out for "${key}" after ${String(timeoutMs)}ms`,
    stage === 'create'
      ? 'Honor the AbortSignal in create() or raise createTimeoutMs.'
      : 'Ensure dispose() resolves promptly or raise disposeTimeoutMs.',
    { retryable: true }
  );
}
