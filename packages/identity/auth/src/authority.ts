import { isThenable } from '@nextrush/http-codec/thenable';
import {
  checkTenantAuthScopeBinding,
  GUARD_DENY_STATUS_KEY,
  StageEffects,
  StageKind,
  type AmbientTenantBinding,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Next, ScopeNode } from '@nextrush/types';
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
  ambientMismatchError,
  assertNoRolesAndGrantsMix,
  findAmbientTenantFailure,
  freezeStringList,
  grantCoversScopePath,
  hasUnsupportedScopeField,
  isValidScopeIdentifier,
  normalizeGrants,
  normalizePrincipal,
  normalizeScope,
  normalizeScopePath,
  readEnforcedAmbientTenant,
  requireAuth,
  setAuth,
  UNSUPPORTED_SCOPE_FIELD,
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

const SCOPE_KEYS = ['tenantId'] as const;

function mergeAmbientTenant(
  requested: Partial<TenantScope> | undefined,
  ambient: AmbientTenantBinding | undefined
): Partial<TenantScope> | undefined {
  if (ambient === undefined) return requested;
  const raw: unknown = requested;
  if (raw !== undefined && (typeof raw !== 'object' || raw === null)) return requested;
  const merged: {
    tenantId?: string;
    path?: readonly ScopeNode[];
  } = { ...requested };
  // Explicit conflicting hints stay in place; the ambient binding is enforced separately.
  merged.tenantId ??= ambient.tenantId;
  if (merged.path === undefined && ambient.path.length > 0) merged.path = ambient.path;
  return merged;
}

export function denyScope(
  ctx: Context,
  auth: AuthenticatedAuthContext,
  tenantId: string | undefined,
  cause: unknown,
  mode: CrossTenantDenialMode | undefined,
  audit: AuthAuditOptions | undefined,
  startedAt: number,
  stage: 'authenticate' | 'authority' = 'authority'
): void | Promise<void> {
  const internalErr = isPassThroughAuthError(cause) ? cause : authScopeDeniedError();
  const err = mode === '404' ? authMaskedNotFoundError() : internalErr;
  const onDecision = audit?.onDecision;
  if (onDecision === undefined) {
    throw err;
  }
  const now = (audit?.clock ?? Date.now)();
  const auditResult = emitAudit(
    onDecision,
    audit?.mandatoryAudit === true,
    {
      timestamp: now,
      durationMs: computeDurationMs(startedAt, now),
      stage,
      decision: 'deny',
      reasonCode: internalErr.code,
      reason: internalErr.message,
      httpStatus: err.status,
      provider: auth.provider,
      method: ctx.method,
      path: ctx.path,
      requestId: readRequestId(ctx),
      principalId: auth.principal.id,
      tenantId,
      sessionId: auth.sessionId,
      impersonatorId: auth.impersonation?.actorId,
      crossTenant: true,
    },
    audit?.minimizeAuditIdentifiers === true,
    audit
  );
  return afterAudit(auditResult, () => {
    throw err;
  });
}

export function continueWithAmbientTenant(
  ctx: Context,
  auth: AuthenticatedAuthContext,
  next: Next,
  downstream: Middleware | undefined,
  mode: CrossTenantDenialMode | undefined,
  audit: AuthAuditOptions
): void | Promise<void> {
  const failure = findAmbientTenantFailure(ctx, auth);
  if (failure !== undefined) {
    const startedAt = audit.onDecision !== undefined ? (audit.clock ?? Date.now)() : 0;
    return denyScope(ctx, auth, auth.scope?.tenantId, failure, mode, audit, startedAt);
  }
  return downstream !== undefined ? downstream(ctx, next) : next();
}

function assertRequestedMatchesCanonical(
  requested: Partial<TenantScope> | undefined,
  canonical: TenantScope,
  explicit: Partial<TenantScope> | undefined
): void {
  if (requested === undefined) return;
  const raw: unknown = requested;
  if (typeof raw !== 'object' || raw === null) {
    throw authScopeDeniedError('Requested scope hint must be an object');
  }
  if (explicit !== undefined && hasUnsupportedScopeField(explicit)) {
    throw authScopeDeniedError(UNSUPPORTED_SCOPE_FIELD);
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
  // Only caller-supplied paths are one-way; the merged ambient path was checked two-way already.
  if (explicit !== undefined && Object.hasOwn(explicit, 'path') && explicit.path !== undefined) {
    if (!grantCoversScopePath(canonical, normalizeScopePath(explicit.path))) {
      throw authScopeDeniedError(
        'Requested scope hint "path" does not match canonical authority scope',
        { details: { field: 'path' } }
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
  readonly allowCrossTenantAmbient?: boolean;
  readonly extractRequestedScope?: (
    ctx: Context,
    auth: AuthenticatedAuthContext<TRole, TPermission>
  ) => Partial<TenantScope> | undefined;
}

export type AuthorityStage<TRole extends string = string, TPermission extends string = string> = (
  ctx: Context,
  next: Next,
  pending?: AuthenticatedAuthContext<TRole, TPermission>
) => void | Promise<void>;

export function resolveAuthority<
  TRole extends string = string,
  TPermission extends string = string,
>(
  resolver: AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>,
  options?: ResolveAuthorityOptions<TRole, TPermission>
): Middleware {
  return createAuthorityStage(resolver, options).middleware;
}

export function createAuthorityStage<
  TRole extends string = string,
  TPermission extends string = string,
>(
  resolver: AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>,
  options?: ResolveAuthorityOptions<TRole, TPermission>
): { readonly middleware: Middleware; readonly run: AuthorityStage<TRole, TPermission> } {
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
  const enforceAmbient = options?.allowCrossTenantAmbient !== true;
  const storeOptions = { replace: true, allowCrossTenantAmbient: !enforceAmbient };
  const clock = options?.clock ?? Date.now;
  const name =
    options?.name ??
    (typeof resolver === 'object' && resolver.name ? `authority:${resolver.name}` : 'authority');

  const handleResolution = (
    ctx: Context,
    next: Next,
    auth: AuthenticatedAuthContext<TRole, TPermission>,
    requested: Partial<TenantScope> | undefined,
    explicit: Partial<TenantScope> | undefined,
    ambient: AmbientTenantBinding | undefined,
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

    const canonicalGrants =
      resolution.grants !== undefined ? normalizeGrants(resolution.grants) : undefined;
    assertNoRolesAndGrantsMix(resolution.roles, resolution.permissions, canonicalGrants);
    const canonicalScope =
      resolution.scope !== undefined ? normalizeScope(resolution.scope) : undefined;
    if (canonicalScope === undefined && canonicalGrants === undefined) {
      return denyScope(
        ctx,
        auth,
        undefined,
        authScopeDeniedError('Authority resolution must supply scope or grants'),
        crossTenantDenialMode,
        options,
        startedAt
      );
    }
    try {
      if (canonicalScope !== undefined) {
        const mismatch = checkTenantAuthScopeBinding(ambient, canonicalScope);
        if (mismatch !== null) throw ambientMismatchError(mismatch);
        assertRequestedMatchesCanonical(requested, canonicalScope, explicit);
      }
    } catch (cause) {
      return denyScope(
        ctx,
        auth,
        canonicalScope?.tenantId,
        cause,
        crossTenantDenialMode,
        options,
        startedAt
      );
    }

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
      ...(canonicalScope !== undefined ? { scope: canonicalScope } : {}),
      ...(canonicalGrants !== undefined ? { grants: canonicalGrants } : {}),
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

    let stored: AuthenticatedAuthContext<TRole, TPermission>;
    try {
      stored = setAuth(ctx, nextAuth, storeOptions);
    } catch (cause) {
      if (!isPassThroughAuthError(cause) || cause.code !== 'AUTHZ_SCOPE_DENIED') throw cause;
      return denyScope(ctx, auth, canonicalScope?.tenantId, cause, crossTenantDenialMode, options, startedAt);
    }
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
        tenantId: canonicalScope?.tenantId,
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

  const run: AuthorityStage<TRole, TPermission> = (ctx, next, pending) => {
    const startedAt = onDecision !== undefined ? clock() : 0;
    const auth = pending ?? requireAuth<TRole, TPermission>(ctx);
    if (Object.hasOwn(auth, 'impersonation') && auth.impersonation !== undefined) {
      validateImpersonation(auth.impersonation, { now: onDecision !== undefined ? startedAt : clock() });
    }
    let ambient: AmbientTenantBinding | undefined;
    if (enforceAmbient) {
      try {
        ambient = readEnforcedAmbientTenant(ctx.state);
      } catch (cause) {
        return denyScope(
          ctx,
          auth,
          auth.scope?.tenantId,
          cause,
          crossTenantDenialMode,
          options,
          startedAt
        );
      }
    }
    const explicit =
      extractRequestedScope !== undefined ? extractRequestedScope(ctx, auth) : undefined;
    const requested = mergeAmbientTenant(explicit, ambient);
    let result: AuthorityResolution<TRole, TPermission> | Promise<AuthorityResolution<TRole, TPermission>>;
    try {
      result = resolveFn({ ctx, auth, requested, signal: ctx.signal });
    } catch (cause) {
      return handleFailure(ctx, auth, cause, startedAt);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (resolved) => handleResolution(ctx, next, auth, requested, explicit, ambient, resolved, startedAt),
        (cause: unknown) => handleFailure(ctx, auth, cause, startedAt)
      );
    }
    return handleResolution(ctx, next, auth, requested, explicit, ambient, result, startedAt);
  };

  const mw: Middleware = (ctx, next) => run(ctx, next);
  const tagged = tagAuthMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects: StageEffects.ENFORCES_AUTHZ,
  });

  if (masked404) {
    (tagged as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 404;
  }

  return { middleware: tagged, run };
}
