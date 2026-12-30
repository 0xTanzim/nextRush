import { isThenable } from '@nextrush/http-codec/thenable';
import { GUARD_DENY_STATUS_KEY, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import {
  afterAudit,
  assertMandatoryAuditConfig,
  computeDurationMs,
  emitAudit,
  readRequestId,
  tagAuthMiddleware,
  throwIfRequestAborted,
} from './audit.js';
import {
  freezeStringList,
  isValidScopeIdentifier,
  normalizePrincipal,
  normalizeScope,
  requireAuth,
  setAuth,
} from './context.js';
import {
  authAuthorityFailedError,
  authConfigError,
  authImpersonationExpiredError,
  authImpersonationForbiddenError,
  authImpersonationInvalidError,
  authImpersonationNestedError,
  authMaskedNotFoundError,
  authScopeDeniedError,
  isPassThroughAuthError,
} from './errors.js';
import type {
  AuthAuditOptions,
  AuthenticatedAuthContext,
  AuthorityResolution,
  AuthorityResolver,
  AuthorityResolverFn,
  CrossTenantDenialMode,
  ImpersonationContext,
  TenantScope,
} from './types.js';

export interface ValidateImpersonationOptions {
  readonly now?: number;
  readonly allowImpersonation?: boolean;
  readonly requiredAction?: string;
}

export function validateImpersonation(
  impersonation: ImpersonationContext,
  options?: ValidateImpersonationOptions
): ImpersonationContext {
  if ((impersonation as unknown) === null || typeof impersonation !== 'object') {
    throw authImpersonationInvalidError('Impersonation context must be an object');
  }
  const raw = impersonation as unknown as Record<string, unknown>;
  if (Object.hasOwn(raw, 'impersonation') && raw.impersonation !== undefined && raw.impersonation !== null) {
    throw authImpersonationNestedError();
  }
  if (options?.allowImpersonation === false) {
    throw authImpersonationForbiddenError('Impersonation is disabled for this endpoint');
  }
  if (typeof impersonation.actorId !== 'string' || impersonation.actorId.trim().length === 0) {
    throw authImpersonationInvalidError('Impersonation actorId must be a non-empty string');
  }
  if (typeof impersonation.reason !== 'string' || impersonation.reason.trim().length === 0) {
    throw authImpersonationInvalidError('Impersonation reason must be a non-empty string');
  }
  const now = options?.now ?? Date.now();
  if (
    typeof impersonation.expiresAt !== 'number' ||
    !Number.isFinite(impersonation.expiresAt) ||
    impersonation.expiresAt <= now
  ) {
    throw authImpersonationExpiredError();
  }
  const allowedActions = freezeStringList(impersonation.allowedActions);
  if (options?.requiredAction !== undefined && !allowedActions.includes(options.requiredAction)) {
    throw authImpersonationForbiddenError(
      `Impersonation session does not allow action "${options.requiredAction}"`
    );
  }
  return impersonation;
}

const SCOPE_KEYS = ['tenantId', 'orgId', 'branchId', 'workspaceId'] as const;

function assertRequestedMatchesCanonical(
  requested: Partial<TenantScope> | undefined,
  canonical: TenantScope
): void {
  if (requested === undefined) return;
  const raw: unknown = requested;
  if (typeof raw !== 'object' || raw === null) {
    throw authScopeDeniedError('Requested scope hint must be an object');
  }
  for (const key of SCOPE_KEYS) {
    if (!Object.hasOwn(requested, key)) continue;
    const hint = requested[key];
    if (hint === undefined) continue;
    if (!isValidScopeIdentifier(hint) || hint !== canonical[key]) {
      throw authScopeDeniedError(
        `Requested scope hint "${key}" does not match canonical authority scope`,
        { details: { field: key } }
      );
    }
  }
}

export interface ResolveAuthorityOptions<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthAuditOptions {
  readonly name?: string;
  readonly crossTenantDenialMode?: CrossTenantDenialMode;
  readonly extractRequestedScope?: (
    ctx: Context,
    auth: AuthenticatedAuthContext<TRole, TPermission>
  ) => Partial<TenantScope> | undefined;
}

export function resolveAuthority<
  TRole extends string = string,
  TPermission extends string = string,
>(
  resolver: AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>,
  options?: ResolveAuthorityOptions<TRole, TPermission>
): Middleware {
  const rawResolve =
    typeof resolver === 'function'
      ? resolver
      : (resolver as AuthorityResolver<TRole, TPermission> | undefined)?.resolve;
  if (typeof rawResolve !== 'function') {
    throw authConfigError('resolveAuthority() requires an AuthorityResolver or resolver function');
  }
  const resolveFn: AuthorityResolverFn<TRole, TPermission> =
    typeof resolver === 'function' ? rawResolve : rawResolve.bind(resolver);
  assertMandatoryAuditConfig(options);

  const extractRequestedScope = options?.extractRequestedScope;
  const onDecision = options?.onDecision;
  const mandatory = options?.mandatoryAudit === true;
  const minimize = options?.minimizeAuditIdentifiers === true;
  const crossTenantDenialMode: CrossTenantDenialMode = options?.crossTenantDenialMode ?? '403';
  const masked404 = crossTenantDenialMode === '404';
  const clock = options?.clock ?? Date.now;
  const name =
    options?.name ??
    (typeof resolver === 'object' && resolver.name ? `authority:${resolver.name}` : 'authority');

  const handleResolution = (
    ctx: Context,
    next: Next,
    auth: AuthenticatedAuthContext<TRole, TPermission>,
    requested: Partial<TenantScope> | undefined,
    resolution: AuthorityResolution<TRole, TPermission>,
    startedAt: number
  ): void | Promise<void> => {
    if (resolution.status !== 'active') {
      const reasonCode = resolution.code ?? 'AUTHZ_SCOPE_DENIED';
      const err = masked404
        ? authMaskedNotFoundError()
        : authScopeDeniedError(
            resolution.reason ??
              (resolution.status === 'inactive'
                ? 'Membership is inactive for the requested scope'
                : 'Principal is not a member of the requested scope'),
            {
              status: resolution.statusCode ?? 403,
              code: reasonCode,
            }
          );
      if (onDecision === undefined) {
        throw err;
      }
      const now = clock();
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: now,
          durationMs: computeDurationMs(startedAt, now),
          stage: 'authority',
          decision: 'deny',
          reasonCode,
          reason: resolution.reason,
          httpStatus: err.status,
          provider: auth.provider,
          method: ctx.method,
          path: ctx.path,
          requestId: readRequestId(ctx),
          principalId: auth.principal.id,
          tenantId: requested?.tenantId ?? auth.scope?.tenantId,
          sessionId: auth.sessionId,
          impersonatorId: auth.impersonation?.actorId,
          ...(masked404 ? { crossTenant: true } : {}),
        },
        minimize,
        options
      );
      return afterAudit(auditResult, () => {
        throw err;
      });
    }

    const canonicalScope = normalizeScope(resolution.scope);
    try {
      assertRequestedMatchesCanonical(requested, canonicalScope);
    } catch (cause) {
      const internalErr = isPassThroughAuthError(cause) ? cause : authScopeDeniedError();
      const err = masked404 ? authMaskedNotFoundError() : internalErr;
      if (onDecision === undefined) {
        throw err;
      }
      const now = clock();
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: now,
          durationMs: computeDurationMs(startedAt, now),
          stage: 'authority',
          decision: 'deny',
          reasonCode: internalErr.code,
          reason: internalErr.message,
          httpStatus: err.status,
          provider: auth.provider,
          method: ctx.method,
          path: ctx.path,
          requestId: readRequestId(ctx),
          principalId: auth.principal.id,
          tenantId: canonicalScope.tenantId,
          sessionId: auth.sessionId,
          impersonatorId: auth.impersonation?.actorId,
          crossTenant: true,
        },
        minimize,
        options
      );
      return afterAudit(auditResult, () => {
        throw err;
      });
    }

    // Canonical replacement: never merge stale token roles/permissions/entitlements/version with live authority.
    const canonicalRoles = freezeStringList(resolution.roles) as readonly TRole[];
    const canonicalPermissions = freezeStringList(resolution.permissions) as readonly TPermission[];
    const nextPrincipal = normalizePrincipal(
      auth.principal,
      canonicalRoles,
      canonicalPermissions,
      resolution.claims ?? {}
    ) as AuthenticatedAuthContext<TRole, TPermission>['principal'];

    const nextAuth: AuthenticatedAuthContext<TRole, TPermission> = {
      status: 'authenticated',
      authenticated: true,
      principal: nextPrincipal,
      provider: auth.provider,
      scope: canonicalScope,
      roles: canonicalRoles,
      permissions: canonicalPermissions,
      authoritySource: 'authority',
      ...(auth.method !== undefined ? { method: auth.method } : {}),
      ...(auth.sessionId !== undefined ? { sessionId: auth.sessionId } : {}),
      ...(auth.impersonation !== undefined ? { impersonation: auth.impersonation } : {}),
      ...(auth.expiresAt !== undefined ? { expiresAt: auth.expiresAt } : {}),
      ...(auth.issuedAt !== undefined ? { issuedAt: auth.issuedAt } : {}),
      ...(auth.raw !== undefined ? { raw: auth.raw } : {}),
      ...(resolution.entitlements !== undefined
        ? { entitlements: freezeStringList(resolution.entitlements) }
        : {}),
      ...(resolution.authorityVersion !== undefined
        ? { authorityVersion: resolution.authorityVersion }
        : {}),
    };

    const stored = setAuth(ctx, nextAuth, { replace: true });
    if (onDecision === undefined) {
      throwIfRequestAborted(ctx);
      return next();
    }
    const now = clock();
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: now,
        durationMs: computeDurationMs(startedAt, now),
        stage: 'authority',
        decision: 'allow',
        reasonCode: 'AUTHZ_SCOPE_RESOLVED',
        httpStatus: 200,
        provider: stored.provider,
        method: ctx.method,
        path: ctx.path,
        requestId: readRequestId(ctx),
        principalId: stored.principal.id,
        tenantId: canonicalScope.tenantId,
        sessionId: stored.sessionId,
        impersonatorId: stored.impersonation?.actorId,
      },
      minimize,
      options
    );
    return afterAudit(auditResult, () => {
      throwIfRequestAborted(ctx);
      return next();
    });
  };

  const handleFailure = (
    ctx: Context,
    auth: AuthenticatedAuthContext<TRole, TPermission>,
    cause: unknown,
    startedAt: number
  ): void | Promise<void> => {
    const err = isPassThroughAuthError(cause)
      ? cause
      : authAuthorityFailedError(undefined, { cause });
    if (onDecision === undefined) {
      throw err;
    }
    const now = clock();
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: now,
        durationMs: computeDurationMs(startedAt, now),
        stage: 'authority',
        decision: 'error',
        reasonCode: err.code,
        httpStatus: err.status,
        provider: auth.provider,
        method: ctx.method,
        path: ctx.path,
        requestId: readRequestId(ctx),
        principalId: auth.principal.id,
        tenantId: auth.scope?.tenantId,
        sessionId: auth.sessionId,
        impersonatorId: auth.impersonation?.actorId,
      },
      minimize,
      options
    );
    return afterAudit(auditResult, () => {
      throw err;
    });
  };

  const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
    const startedAt = onDecision !== undefined ? clock() : 0;
    const auth = requireAuth<TRole, TPermission>(ctx);
    if (Object.hasOwn(auth, 'impersonation') && auth.impersonation !== undefined) {
      validateImpersonation(auth.impersonation, { now: onDecision !== undefined ? startedAt : clock() });
    }
    const requested = extractRequestedScope?.(ctx, auth);
    let result: AuthorityResolution<TRole, TPermission> | Promise<AuthorityResolution<TRole, TPermission>>;
    try {
      result = resolveFn({ ctx, auth, requested, signal: ctx.signal });
    } catch (cause) {
      return handleFailure(ctx, auth, cause, startedAt);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (resolved) => handleResolution(ctx, next, auth, requested, resolved, startedAt),
        (cause: unknown) => handleFailure(ctx, auth, cause, startedAt)
      );
    }
    return handleResolution(ctx, next, auth, requested, result, startedAt);
  };

  const tagged = tagAuthMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects: StageEffects.ENFORCES_AUTHZ,
  });

  if (masked404) {
    (tagged as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 404;
  }

  return tagged;
}
