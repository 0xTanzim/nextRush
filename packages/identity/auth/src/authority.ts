import { isThenable } from '@nextrush/http-codec/thenable';
import { StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { assertMandatoryAuditConfig, emitAudit, tagAuthMiddleware } from './audit.js';
import {
  freezeStringList,
  normalizePrincipal,
  normalizeScope,
  requireAuth,
  setAuth,
} from './context.js';
import {
  AuthError,
  authAuthorityFailedError,
  authConfigError,
  authImpersonationExpiredError,
  authImpersonationForbiddenError,
  authImpersonationInvalidError,
  authImpersonationNestedError,
  authScopeDeniedError,
} from './errors.js';
import type {
  AuthAuditOptions,
  AuthenticatedAuthContext,
  AuthorityResolution,
  AuthorityResolver,
  AuthorityResolverFn,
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
  for (const key of SCOPE_KEYS) {
    const hint = requested[key];
    if (hint !== undefined && hint !== canonical[key]) {
      throw authScopeDeniedError(
        `Requested scope hint "${key}" does not match canonical authority scope`,
        { details: { field: key } }
      );
    }
  }
}

export interface ResolveAuthorityOptions extends AuthAuditOptions {
  readonly name?: string;
  readonly extractRequestedScope?: (
    ctx: Context,
    auth: AuthenticatedAuthContext
  ) => Partial<TenantScope> | undefined;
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

export function resolveAuthority(
  resolver: AuthorityResolver | AuthorityResolverFn,
  options?: ResolveAuthorityOptions
): Middleware {
  const rawResolve =
    typeof resolver === 'function' ? resolver : (resolver as AuthorityResolver | undefined)?.resolve;
  if (typeof rawResolve !== 'function') {
    throw authConfigError('resolveAuthority() requires an AuthorityResolver or resolver function');
  }
  const resolveFn: AuthorityResolverFn =
    typeof resolver === 'function' ? rawResolve : rawResolve.bind(resolver);
  assertMandatoryAuditConfig(options);

  const extractRequestedScope = options?.extractRequestedScope;
  const onDecision = options?.onDecision;
  const mandatory = options?.mandatoryAudit === true;
  const minimize = options?.minimizeAuditIdentifiers === true;
  const clock = options?.clock ?? Date.now;
  const name =
    options?.name ??
    (typeof resolver === 'object' && resolver.name ? `authority:${resolver.name}` : 'authority');

  const handleResolution = (
    ctx: Context,
    next: Next,
    auth: AuthenticatedAuthContext,
    requested: Partial<TenantScope> | undefined,
    resolution: AuthorityResolution
  ): void | Promise<void> => {
    if (resolution.status !== 'active') {
      const err = authScopeDeniedError(
        resolution.reason ??
          (resolution.status === 'inactive'
            ? 'Membership is inactive for the requested scope'
            : 'Principal is not a member of the requested scope'),
        {
          status: resolution.statusCode ?? 403,
          code: resolution.code ?? 'AUTHZ_SCOPE_DENIED',
        }
      );
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: clock(),
          stage: 'authority',
          decision: 'deny',
          reasonCode: err.code,
          reason: resolution.reason,
          httpStatus: err.status,
          provider: auth.provider,
          method: ctx.method,
          path: ctx.path,
          principalId: auth.principal.id,
          tenantId: requested?.tenantId ?? auth.scope?.tenantId,
          sessionId: auth.sessionId,
          impersonatorId: auth.impersonation?.actorId,
        },
        minimize
      );
      return afterAudit(auditResult, () => {
        throw err;
      });
    }

    const canonicalScope = normalizeScope(resolution.scope);
    try {
      assertRequestedMatchesCanonical(requested, canonicalScope);
    } catch (cause) {
      const err = cause instanceof AuthError ? cause : authScopeDeniedError();
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: clock(),
          stage: 'authority',
          decision: 'deny',
          reasonCode: err.code,
          reason: err.message,
          httpStatus: err.status,
          provider: auth.provider,
          method: ctx.method,
          path: ctx.path,
          principalId: auth.principal.id,
          tenantId: canonicalScope.tenantId,
          sessionId: auth.sessionId,
          impersonatorId: auth.impersonation?.actorId,
          crossTenant: true,
        },
        minimize
      );
      return afterAudit(auditResult, () => {
        throw err;
      });
    }

    // Canonical replacement: never merge stale token roles/permissions/entitlements/version with live authority.
    const canonicalRoles = freezeStringList(resolution.roles);
    const canonicalPermissions = freezeStringList(resolution.permissions);
    const nextPrincipal = normalizePrincipal(
      auth.principal,
      canonicalRoles,
      canonicalPermissions,
      resolution.claims ?? {}
    );

    const nextAuth: AuthenticatedAuthContext = {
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
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: clock(),
        stage: 'authority',
        decision: 'allow',
        reasonCode: 'AUTHZ_SCOPE_RESOLVED',
        httpStatus: 200,
        provider: stored.provider,
        method: ctx.method,
        path: ctx.path,
        principalId: stored.principal.id,
        tenantId: canonicalScope.tenantId,
        sessionId: stored.sessionId,
        impersonatorId: stored.impersonation?.actorId,
      },
      minimize
    );
    return afterAudit(auditResult, () => next());
  };

  const handleFailure = (
    ctx: Context,
    auth: AuthenticatedAuthContext,
    cause: unknown
  ): void | Promise<void> => {
    const err = cause instanceof AuthError ? cause : authAuthorityFailedError(undefined, { cause });
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: clock(),
        stage: 'authority',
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
      validateImpersonation(auth.impersonation, { now: clock() });
    }
    const requested = extractRequestedScope?.(ctx, auth);
    let result: AuthorityResolution | Promise<AuthorityResolution>;
    try {
      result = resolveFn({ ctx, auth, requested, signal: ctx.signal });
    } catch (cause) {
      return handleFailure(ctx, auth, cause);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (resolved) => handleResolution(ctx, next, auth, requested, resolved),
        (cause: unknown) => handleFailure(ctx, auth, cause)
      );
    }
    return handleResolution(ctx, next, auth, requested, result);
  };

  return tagAuthMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects: StageEffects.ENFORCES_AUTHZ,
  });
}
