import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { isThenable } from '@nextrush/http-codec/thenable';
import { GUARD_DENY_STATUS_KEY, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { assertMandatoryAuditConfig, emitAudit, tagAuthMiddleware } from './audit.js';
import { validateImpersonation } from './authority.js';
import { cloneAndFreezeValue, requireAuth } from './context.js';
import {
  AuthError,
  authConfigError,
  authMaskedNotFoundError,
  authzConstraintInvalidError,
  authzDeniedError,
  authzEvaluationFailedError,
  authzEvaluatorTimeoutError,
} from './errors.js';
import type {
  AuthAuditOptions,
  AuthenticatedAuthContext,
  AuthorizationDecision,
  CrossTenantDenialMode,
  PolicyEvaluator,
  PolicyEvaluatorFn,
  PolicyEvaluatorObject,
  ScopeConstraint,
  ScopeConstraintOp,
  ScopeConstraintValidationOptions,
  TenantScope,
} from './types.js';

const DEFAULT_ALLOWED_OPS: ReadonlySet<ScopeConstraintOp> = new Set<ScopeConstraintOp>([
  'eq',
  'neq',
  'in',
  'not_in',
  'exists',
]);

function toReadonlySet<T extends string>(input: readonly T[] | ReadonlySet<T>): ReadonlySet<T> {
  return input instanceof Set ? input : new Set<T>(input);
}

export function validateScopeConstraints(
  constraints: readonly ScopeConstraint[],
  options: ScopeConstraintValidationOptions
): readonly ScopeConstraint[] {
  const allowedFields = toReadonlySet(options.allowedFields);
  const allowedOps =
    options.allowedOps !== undefined ? toReadonlySet(options.allowedOps) : DEFAULT_ALLOWED_OPS;
  const authoritativeTenantId = options.tenantId;

  const out: ScopeConstraint[] = [];
  for (let i = 0; i < constraints.length; i++) {
    const item: unknown = constraints[i];
    if (typeof item !== 'object' || item === null) {
      throw authzConstraintInvalidError(`ScopeConstraint at index ${String(i)} must be an object`);
    }
    const { field, op, value } = item as ScopeConstraint;
    if (typeof field !== 'string' || field.length === 0 || isForbiddenProtoKey(field)) {
      throw authzConstraintInvalidError(`Invalid or forbidden constraint field "${field}"`);
    }
    if (!allowedFields.has(field)) {
      throw authzConstraintInvalidError(`Constraint field "${field}" is not allowlisted`);
    }
    if (!allowedOps.has(op)) {
      throw authzConstraintInvalidError(`Constraint operator "${op}" is not allowlisted`);
    }
    if ((op === 'in' || op === 'not_in') && !Array.isArray(value)) {
      throw authzConstraintInvalidError(
        `Constraint operator "${op}" on field "${field}" requires an array value`
      );
    }
    if (field === 'tenantId') {
      if (authoritativeTenantId === undefined) {
        throw authzConstraintInvalidError(
          'Cannot constrain tenantId without a canonical tenant scope'
        );
      }
      if (op !== 'eq' || value !== authoritativeTenantId) {
        throw authzConstraintInvalidError(
          'User-supplied constraints must not override the canonical tenantId'
        );
      }
    }
    const frozenValue = value !== undefined ? cloneAndFreezeValue(value) : undefined;
    out.push(Object.freeze({ field, op, ...(frozenValue !== undefined ? { value: frozenValue } : {}) }));
  }
  return Object.freeze(out);
}

export function buildScopedFilter(
  tenantScope: TenantScope,
  userConstraints: readonly ScopeConstraint[],
  options: ScopeConstraintValidationOptions
): readonly ScopeConstraint[] {
  const validated = validateScopeConstraints(userConstraints, {
    ...options,
    tenantId: tenantScope.tenantId,
  });
  const anchor: ScopeConstraint = Object.freeze({
    field: 'tenantId',
    op: 'eq',
    value: tenantScope.tenantId,
  });
  return Object.freeze([anchor, ...validated]);
}

export interface AuthorizeOptions extends AuthAuditOptions {
  readonly name?: string;
  readonly timeoutMs?: number;
  readonly action?: string;
  readonly allowImpersonation?: boolean;
  readonly crossTenantDenialMode?: CrossTenantDenialMode;
  readonly constraintValidation?: ScopeConstraintValidationOptions;
}

function normalizeDecision(decision: AuthorizationDecision): {
  readonly allow: boolean;
  readonly reasonCode: string;
  readonly reason?: string;
  readonly crossTenant: boolean;
  readonly constraints?: readonly ScopeConstraint[];
} {
  if (typeof decision === 'boolean') {
    return {
      allow: decision,
      reasonCode: decision ? 'AUTHZ_ALLOWED' : 'AUTHZ_DENIED',
      crossTenant: false,
    };
  }
  const crossTenant = decision.crossTenant === true;
  return {
    allow: decision.allow,
    reasonCode:
      decision.reasonCode ??
      (decision.allow
        ? 'AUTHZ_ALLOWED'
        : crossTenant
          ? 'AUTHZ_CROSS_TENANT_DENIED'
          : 'AUTHZ_DENIED'),
    reason: decision.reason,
    crossTenant,
    constraints: decision.constraints,
  };
}

function afterAudit(
  auditResult: void | Promise<void>,
  thenFn: () => void | Promise<void>
): void | Promise<void> {
  if (isThenable(auditResult)) {
    return Promise.resolve(auditResult).then(thenFn);
  }
  return thenFn();
}

function runWithSignalAndTimeout(
  fn: PolicyEvaluatorFn,
  ctx: Context,
  auth: AuthenticatedAuthContext,
  timeoutMs: number | undefined
): AuthorizationDecision | Promise<AuthorizationDecision> {
  const outerSignal = ctx.signal as AbortSignal | undefined;
  if (timeoutMs === undefined) {
    return fn(ctx, auth, outerSignal ?? new AbortController().signal);
  }

  const controller = new AbortController();
  let timedOut = false;
  let onOuterAbort: (() => void) | undefined;
  if (outerSignal !== undefined) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      onOuterAbort = () => {
        controller.abort(outerSignal.reason);
      };
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const cleanup = (timer: ReturnType<typeof setTimeout> | undefined): void => {
    if (timer !== undefined) clearTimeout(timer);
    if (outerSignal !== undefined && onOuterAbort !== undefined) {
      outerSignal.removeEventListener('abort', onOuterAbort);
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const err = authzEvaluatorTimeoutError(timeoutMs);
      controller.abort(err);
      reject(err);
    }, timeoutMs);
  });

  let rawResult: AuthorizationDecision | Promise<AuthorizationDecision>;
  try {
    rawResult = fn(ctx, auth, controller.signal);
  } catch (cause) {
    cleanup(timer);
    throw cause;
  }

  if (!isThenable(rawResult)) {
    cleanup(timer);
    return rawResult;
  }

  const evalPromise = Promise.resolve(rawResult);
  // Prevent unhandledRejection if the evaluator rejects after timeout won the race.
  evalPromise.catch(() => undefined);

  return Promise.race([evalPromise, timeoutPromise]).then(
    (decision) => {
      cleanup(timer);
      return decision;
    },
    (cause: unknown) => {
      cleanup(timer);
      if (timedOut) {
        throw authzEvaluatorTimeoutError(timeoutMs, { cause });
      }
      throw cause;
    }
  );
}

export function authorize(
  evaluator: PolicyEvaluator,
  options?: AuthorizeOptions
): Middleware {
  const evalFn: PolicyEvaluatorFn | undefined =
    typeof evaluator === 'function' ? evaluator : (evaluator as PolicyEvaluatorObject | undefined)?.evaluate;
  if (typeof evalFn !== 'function') {
    throw authConfigError('authorize() requires a policy evaluator function or { evaluate } object');
  }
  const timeoutMs = options?.timeoutMs;
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw authConfigError('authorize(): timeoutMs must be a finite positive number');
  }
  assertMandatoryAuditConfig(options);

  const action = options?.action;
  const allowImpersonation = options?.allowImpersonation;
  const crossTenantDenialMode: CrossTenantDenialMode = options?.crossTenantDenialMode ?? '403';
  const constraintValidation = options?.constraintValidation;
  const onDecision = options?.onDecision;
  const mandatory = options?.mandatoryAudit === true;
  const minimize = options?.minimizeAuditIdentifiers === true;
  const clock = options?.clock ?? Date.now;
  const name =
    options?.name ??
    (typeof evaluator === 'object' && evaluator.name ? `authz:${evaluator.name}` : 'authorize');

  const handleDecision = (
    ctx: Context,
    next: Next,
    auth: AuthenticatedAuthContext,
    raw: AuthorizationDecision
  ): void | Promise<void> => {
    const decision = normalizeDecision(raw);
    if (decision.allow) {
      if (decision.constraints !== undefined && constraintValidation !== undefined) {
        try {
          validateScopeConstraints(decision.constraints, {
            ...constraintValidation,
            tenantId: auth.scope?.tenantId ?? constraintValidation.tenantId,
          });
        } catch (cause) {
          const err =
            cause instanceof AuthError ? cause : authzConstraintInvalidError(undefined, { cause });
          const denyAudit = emitAudit(
            onDecision,
            mandatory,
            {
              timestamp: clock(),
              stage: 'authorize',
              decision: 'deny',
              reasonCode: err.code,
              reason: err.message,
              httpStatus: err.status,
              provider: auth.provider,
              method: ctx.method,
              path: ctx.path,
              principalId: auth.principal.id,
              tenantId: auth.scope?.tenantId,
              sessionId: auth.sessionId,
              impersonatorId: auth.impersonation?.actorId,
            },
            minimize
          );
          return afterAudit(denyAudit, () => {
            throw err;
          });
        }
      }
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: clock(),
          stage: 'authorize',
          decision: 'allow',
          reasonCode: decision.reasonCode,
          reason: decision.reason,
          httpStatus: 200,
          provider: auth.provider,
          method: ctx.method,
          path: ctx.path,
          principalId: auth.principal.id,
          tenantId: auth.scope?.tenantId,
          sessionId: auth.sessionId,
          impersonatorId: auth.impersonation?.actorId,
        },
        minimize
      );
      return afterAudit(auditResult, () => next());
    }

    const masked404 = decision.crossTenant && crossTenantDenialMode === '404';
    const httpStatus = masked404 ? 404 : 403;
    // Mask cross-tenant denials to generic 404 with no code/fix hint; retain real reasonCode in audit only.
    const err = masked404
      ? authMaskedNotFoundError()
      : authzDeniedError(decision.reason ?? 'Access denied', {
          status: httpStatus,
          code: decision.reasonCode,
        });
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: clock(),
        stage: 'authorize',
        decision: 'deny',
        reasonCode: decision.reasonCode,
        reason: decision.reason,
        httpStatus,
        provider: auth.provider,
        method: ctx.method,
        path: ctx.path,
        principalId: auth.principal.id,
        tenantId: auth.scope?.tenantId,
        sessionId: auth.sessionId,
        impersonatorId: auth.impersonation?.actorId,
        ...(decision.crossTenant ? { crossTenant: true } : {}),
      },
      minimize
    );
    return afterAudit(auditResult, () => {
      throw err;
    });
  };

  const handleFailure = (
    ctx: Context,
    auth: AuthenticatedAuthContext,
    cause: unknown
  ): void | Promise<void> => {
    const err =
      cause instanceof AuthError && cause.code === 'AUTHZ_EVALUATOR_TIMEOUT'
        ? cause
        : authzEvaluationFailedError(undefined, { cause });
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: clock(),
        stage: 'authorize',
        decision: 'error',
        reasonCode: err.code,
        httpStatus: err.status,
        provider: auth.provider,
        method: ctx.method,
        path: ctx.path,
        principalId: auth.principal.id,
        tenantId: auth.scope?.tenantId,
        sessionId: auth.sessionId,
        impersonatorId: auth.impersonation?.actorId,
      },
      minimize
    );
    return afterAudit(auditResult, () => {
      throw err;
    });
  };

  const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
    const auth = requireAuth(ctx);
    if (Object.hasOwn(auth, 'impersonation') && auth.impersonation !== undefined) {
      validateImpersonation(auth.impersonation, {
        now: clock(),
        allowImpersonation,
        requiredAction: action,
      });
    }
    let result: AuthorizationDecision | Promise<AuthorizationDecision>;
    try {
      result = runWithSignalAndTimeout(evalFn, ctx, auth, timeoutMs);
    } catch (cause) {
      return handleFailure(ctx, auth, cause);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (decision) => handleDecision(ctx, next, auth, decision),
        (cause: unknown) => handleFailure(ctx, auth, cause)
      );
    }
    return handleDecision(ctx, next, auth, result);
  };

  const tagged = tagAuthMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects: StageEffects.ENFORCES_AUTHZ,
  });

  if (crossTenantDenialMode === '404') {
    (tagged as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 404;
  }

  return tagged;
}
