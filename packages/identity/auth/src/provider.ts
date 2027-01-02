import { isThenable } from '@nextrush/http-codec/thenable';
import { StageEffects, StageKind } from '@nextrush/stage-meta';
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
import { denyScope, validateImpersonation, type AuthorityStage } from './authority.js';
import {
  assertNoRolesAndGrantsMix,
  findAmbientTenantFailure,
  freezeStringList,
  normalizeGrants,
  normalizeScope,
  prepareAuth,
  sanitizeClaims,
  setAuth,
  storeAuth,
} from './context.js';
import {
  authConfigError,
  authInvalidCredentialsError,
  authProviderFailedError,
  authRequiredError,
  isPassThroughAuthError,
} from './errors.js';
import type {
  AuthAuditOptions,
  AuthenticatedAuthContext,
  AuthMethod,
  AuthMode,
  AuthProvider,
  AuthResolution,
  CrossTenantDenialMode,
  ImpersonationContext,
  ScopedGrantInput,
  TenantScope,
} from './types.js';

interface OkAuthBaseInput<TMeta extends object = Record<string, unknown>> {
  readonly id: string;
  readonly scope?: TenantScope<TMeta>;
  readonly method?: AuthMethod;
  readonly sessionId?: string;
  readonly entitlements?: readonly string[];
  readonly impersonation?: ImpersonationContext;
  readonly claims?: Readonly<Record<string, unknown>>;
  readonly email?: string;
  readonly name?: string;
  readonly type?: string;
  readonly provider?: string;
  readonly authorityVersion?: string | number;
  readonly expiresAt?: number;
  readonly issuedAt?: number;
  readonly raw?: unknown;
}

export type OkAuthInput<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> =
  | (OkAuthBaseInput<TMeta> & {
      readonly roles?: readonly TRole[];
      readonly permissions?: readonly TPermission[];
      readonly grants?: undefined;
    })
  | (OkAuthBaseInput<TMeta> & {
      readonly grants: readonly ScopedGrantInput<TRole, TPermission>[];
      readonly roles?: undefined;
      readonly permissions?: undefined;
    });

export interface UnauthenticatedOptions {
  readonly code?: string;
  readonly statusCode?: number;
  readonly fix?: string;
  readonly cause?: unknown;
  readonly provider?: string;
}

export function okAuth<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
>(
  input: OkAuthInput<TRole, TPermission, TMeta>
): { readonly status: 'authenticated'; readonly auth: AuthenticatedAuthContext<TRole, TPermission, TMeta> } {
  const grants = input.grants !== undefined ? normalizeGrants(input.grants) : undefined;
  assertNoRolesAndGrantsMix(input.roles, input.permissions, grants);
  const roles = freezeStringList(input.roles) as readonly TRole[];
  const permissions = freezeStringList(input.permissions) as readonly TPermission[];
  const claims = sanitizeClaims(input.claims);
  const scope = input.scope !== undefined ? normalizeScope<TMeta>(input.scope) : undefined;
  const entitlements =
    input.entitlements !== undefined ? freezeStringList(input.entitlements) : undefined;
  const provider = input.provider ?? '';
  const auth: AuthenticatedAuthContext<TRole, TPermission, TMeta> = {
    status: 'authenticated',
    authenticated: true,
    authoritySource: 'token',
    provider,
    roles,
    permissions,
    principal: {
      id: input.id,
      roles,
      permissions,
      claims,
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(provider.length > 0 ? { provider } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
    },
    ...(input.method !== undefined ? { method: input.method } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(grants !== undefined ? { grants } : {}),
    ...(entitlements !== undefined ? { entitlements } : {}),
    ...(input.impersonation !== undefined ? { impersonation: input.impersonation } : {}),
    ...(input.authorityVersion !== undefined ? { authorityVersion: input.authorityVersion } : {}),
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    ...(input.issuedAt !== undefined ? { issuedAt: input.issuedAt } : {}),
    ...(input.raw !== undefined ? { raw: input.raw } : {}),
  };
  return { status: 'authenticated', auth };
}

export function unauthenticated(
  reason?: string,
  options?: UnauthenticatedOptions
): Extract<AuthResolution, { readonly status: 'unauthenticated' }> {
  return {
    status: 'unauthenticated',
    ...(reason !== undefined ? { reason } : {}),
    ...(options?.code !== undefined ? { code: options.code } : {}),
    ...(options?.statusCode !== undefined ? { statusCode: options.statusCode } : {}),
    ...(options?.fix !== undefined ? { fix: options.fix } : {}),
    ...(options?.cause !== undefined ? { cause: options.cause } : {}),
    ...(options?.provider !== undefined ? { provider: options.provider } : {}),
  };
}

export function abstain(
  reason?: string
): Extract<AuthResolution, { readonly status: 'abstain' }> {
  return {
    status: 'abstain',
    ...(reason !== undefined ? { reason } : {}),
  };
}

export interface ComposeProvidersOptions {
  readonly name?: string;
  readonly selectProvider?: (ctx: Context) => AuthProvider | string | undefined;
}

export interface AuthenticateOptions extends AuthAuditOptions {
  readonly name?: string;
  readonly mode?: AuthMode;
  readonly replace?: boolean;
  readonly crossTenantDenialMode?: CrossTenantDenialMode;
  readonly allowCrossTenantAmbient?: boolean;
}

function attachProviderName<
  TRole extends string = string,
  TPermission extends string = string,
>(
  res: AuthResolution<TRole, TPermission>,
  providerName: string
): AuthResolution<TRole, TPermission> {
  if (res.status === 'authenticated') {
    const resolvedProvider = res.auth.provider || providerName;
    const needsAuthProvider = !res.auth.provider;
    const needsPrincipalProvider =
      res.auth.principal.provider === undefined && resolvedProvider.length > 0;
    if (!needsAuthProvider && !needsPrincipalProvider) return res;
    return {
      status: 'authenticated',
      auth: {
        ...res.auth,
        provider: resolvedProvider,
        ...(needsPrincipalProvider
          ? { principal: { ...res.auth.principal, provider: resolvedProvider } }
          : {}),
      },
    };
  }
  if (res.provider !== undefined) return res;
  return { ...res, provider: providerName };
}

function runProviderSequence<
  TRole extends string = string,
  TPermission extends string = string,
>(
  providers: readonly AuthProvider<TRole, TPermission>[],
  index: number,
  ctx: Context,
  signal?: AbortSignal
): AuthResolution<TRole, TPermission> | Promise<AuthResolution<TRole, TPermission>> {
  for (let i = index; i < providers.length; i++) {
    const current = providers[i];
    if (current === undefined) continue;
    const res = current.authenticate(ctx, signal);
    if (isThenable(res)) {
      return Promise.resolve(res).then((resolved) => {
        const tagged = attachProviderName(resolved, current.name);
        if (tagged.status !== 'abstain') return tagged;
        return runProviderSequence(providers, i + 1, ctx, signal);
      });
    }
    const tagged = attachProviderName(res, current.name);
    if (tagged.status !== 'abstain') return tagged;
  }
  return { status: 'abstain', reason: 'No authentication provider claimed the request' };
}

export function composeProviders<
  TRole extends string = string,
  TPermission extends string = string,
>(
  providers: readonly AuthProvider<TRole, TPermission>[],
  options?: ComposeProvidersOptions
): AuthProvider<TRole, TPermission> {
  const rawProviders: unknown = providers;
  if (!Array.isArray(rawProviders) || rawProviders.length === 0) {
    throw authConfigError('composeProviders() requires at least one AuthProvider');
  }
  const snapshot: readonly AuthProvider<TRole, TPermission>[] = Object.freeze([...providers]);
  const byName = new Map<string, AuthProvider<TRole, TPermission>>();
  for (let i = 0; i < snapshot.length; i++) {
    const p = snapshot[i];
    if (p === undefined || typeof p.authenticate !== 'function') {
      throw authConfigError(`composeProviders(): provider at index ${String(i)} is invalid`);
    }
    if (!byName.has(p.name)) {
      byName.set(p.name, p);
    }
  }
  const selectProvider = options?.selectProvider;

  return {
    name: options?.name ?? `composed(${snapshot.map((p) => p.name).join(',')})`,
    authenticate(
      ctx: Context,
      signal?: AbortSignal
    ): AuthResolution<TRole, TPermission> | Promise<AuthResolution<TRole, TPermission>> {
      if (selectProvider !== undefined) {
        const selected: unknown = selectProvider(ctx);
        if (selected !== undefined) {
          let target: AuthProvider<TRole, TPermission> | undefined;
          let invalidReason: string | undefined;
          if (selected === null) {
            invalidReason = 'Auth provider selection returned null';
          } else if (typeof selected === 'string') {
            target = byName.get(selected);
            if (target === undefined) {
              invalidReason = `Unknown auth provider "${selected}"`;
            }
          } else if (
            typeof selected === 'object' &&
            typeof (selected as { authenticate?: unknown }).authenticate === 'function'
          ) {
            target = selected as AuthProvider<TRole, TPermission>;
          } else {
            invalidReason = 'Auth provider selection returned an invalid provider';
          }

          if (target === undefined) {
            return {
              status: 'unauthenticated',
              code: 'AUTH_INVALID_CREDENTIALS',
              statusCode: 401,
              reason: invalidReason ?? 'Invalid auth provider selection',
            };
          }
          const res = target.authenticate(ctx, signal);
          if (isThenable(res)) {
            return Promise.resolve(res).then((resolved) =>
              attachProviderName(resolved, target.name)
            );
          }
          return attachProviderName(res, target.name);
        }
      }
      return runProviderSequence(snapshot, 0, ctx, signal);
    },
  };
}

export function authenticate<
  TRole extends string = string,
  TPermission extends string = string,
>(
  provider: AuthProvider<TRole, TPermission>,
  options?: AuthenticateOptions
): Middleware {
  return createAuthenticateStage(provider, options);
}

export function createAuthenticateStage<
  TRole extends string = string,
  TPermission extends string = string,
>(
  provider: AuthProvider<TRole, TPermission>,
  options: AuthenticateOptions | undefined,
  chain?: {
    readonly authority: AuthorityStage<TRole, TPermission> | undefined;
    readonly afterStored: Middleware;
  }
): Middleware {
  if (typeof (provider as AuthProvider<TRole, TPermission> | undefined)?.authenticate !== 'function') {
    throw authConfigError('authenticate() requires a valid AuthProvider');
  }
  assertMandatoryAuditConfig(options);

  const mode: AuthMode = options?.mode ?? 'required';
  const replace = options?.replace === true;
  const binding = options?.allowCrossTenantAmbient === true ? 'allow-cross-tenant' : 'enforce';
  const crossTenantDenialMode = options?.crossTenantDenialMode;
  const onDecision = options?.onDecision;
  const mandatory = options?.mandatoryAudit === true;
  const minimize = options?.minimizeAuditIdentifiers === true;
  const clock = options?.clock ?? Date.now;
  const name = options?.name ?? `auth:${provider.name}:${mode}`;

  const handleResolution = (
    ctx: Context,
    next: Next,
    raw: AuthResolution<TRole, TPermission>,
    startedAt: number
  ): void | Promise<void> => {
    const res = attachProviderName(raw, provider.name);
    if (res.status === 'authenticated') {
      if (Object.hasOwn(res.auth, 'impersonation') && res.auth.impersonation !== undefined) {
        const checkAt = clock();
        try {
          validateImpersonation(res.auth.impersonation, { now: checkAt });
        } catch (cause) {
          const err = isPassThroughAuthError(cause)
            ? cause
            : authInvalidCredentialsError(undefined, { cause });
          const auditResult =
            onDecision !== undefined
              ? emitAudit(
                  onDecision,
                  mandatory,
                  {
                    timestamp: checkAt,
                    durationMs: computeDurationMs(startedAt, checkAt),
                    stage: 'authenticate',
                    decision: 'deny',
                    reasonCode: err.code,
                    reason: err.message,
                    httpStatus: err.status,
                    provider: res.auth.provider || provider.name,
                    method: ctx.method,
                    path: ctx.path,
                    requestId: readRequestId(ctx),
                    principalId: res.auth.principal.id,
                    tenantId: res.auth.scope?.tenantId,
                    sessionId: res.auth.sessionId,
                  },
                  minimize,
                  options
                )
              : undefined;
          return afterAudit(auditResult, () => {
            throw err;
          });
        }
      }
      const stored = prepareAuth(ctx, res.auth, replace);
      let proceed: () => void | Promise<void> = next;
      const failure = binding === 'enforce' ? findAmbientTenantFailure(ctx, stored) : undefined;
      if (failure === undefined) {
        storeAuth(ctx, stored, binding === 'enforce' ? 'verified' : binding);
        if (chain !== undefined) proceed = () => chain.afterStored(ctx, next);
      } else if (chain?.authority !== undefined) {
        // A stale token scope stays off ctx.state until authority replaces it.
        const authority = chain.authority;
        proceed = () => authority(ctx, next, stored);
      } else {
        return denyScope(
          ctx,
          stored,
          stored.scope?.tenantId,
          failure,
          crossTenantDenialMode,
          options,
          startedAt,
          'authenticate'
        );
      }
      if (onDecision === undefined) {
        throwIfRequestAborted(ctx);
        return proceed();
      }
      const now = clock();
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: now,
          durationMs: computeDurationMs(startedAt, now),
          stage: 'authenticate',
          decision: 'allow',
          reasonCode: 'AUTH_AUTHENTICATED',
          httpStatus: 200,
          provider: stored.provider,
          method: ctx.method,
          path: ctx.path,
          requestId: readRequestId(ctx),
          principalId: stored.principal.id,
          tenantId: stored.scope?.tenantId,
          sessionId: stored.sessionId,
          impersonatorId: stored.impersonation?.actorId,
        },
        minimize,
        options
      );
      return afterAudit(auditResult, () => {
        throwIfRequestAborted(ctx);
        return proceed();
      });
    }

    if (res.status === 'unauthenticated') {
      const err = authInvalidCredentialsError(res.reason ?? 'Invalid or expired credentials', {
        status: res.statusCode ?? 401,
        code: res.code ?? 'AUTH_INVALID_CREDENTIALS',
        ...(res.fix !== undefined ? { fix: res.fix } : {}),
        ...(res.cause !== undefined ? { cause: res.cause } : {}),
      });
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
          stage: 'authenticate',
          decision: 'deny',
          reasonCode: err.code,
          reason: res.reason,
          httpStatus: err.status,
          provider: res.provider ?? provider.name,
          method: ctx.method,
          path: ctx.path,
          requestId: readRequestId(ctx),
        },
        minimize,
        options
      );
      return afterAudit(auditResult, () => {
        throw err;
      });
    }

    if (mode === 'optional') {
      setAuth(
        ctx,
        {
          status: 'unauthenticated',
          authenticated: false,
          ...(res.reason !== undefined ? { reason: res.reason } : {}),
          provider: res.provider ?? provider.name,
        },
        { replace }
      );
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
          stage: 'authenticate',
          decision: 'abstain',
          reasonCode: 'AUTH_ABSTAIN',
          reason: res.reason,
          httpStatus: 200,
          provider: res.provider ?? provider.name,
          method: ctx.method,
          path: ctx.path,
          requestId: readRequestId(ctx),
        },
        minimize,
        options
      );
      return afterAudit(auditResult, () => {
        throwIfRequestAborted(ctx);
        return next();
      });
    }

    const err = authRequiredError(res.reason ?? 'Authentication required');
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
        stage: 'authenticate',
        decision: 'deny',
        reasonCode: err.code,
        reason: res.reason,
        httpStatus: err.status,
        provider: res.provider ?? provider.name,
        method: ctx.method,
        path: ctx.path,
        requestId: readRequestId(ctx),
      },
      minimize,
      options
    );
    return afterAudit(auditResult, () => {
      throw err;
    });
  };

  const handleFailure = (ctx: Context, cause: unknown, startedAt: number): void | Promise<void> => {
    const err = isPassThroughAuthError(cause)
      ? cause
      : authProviderFailedError(undefined, { cause });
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
        stage: 'authenticate',
        decision: 'error',
        reasonCode: err.code,
        httpStatus: err.status,
        provider: provider.name,
        method: ctx.method,
        path: ctx.path,
        requestId: readRequestId(ctx),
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
    let result: AuthResolution<TRole, TPermission> | Promise<AuthResolution<TRole, TPermission>>;
    try {
      result = provider.authenticate(ctx, ctx.signal);
    } catch (cause) {
      return handleFailure(ctx, cause, startedAt);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (resolved) => handleResolution(ctx, next, resolved, startedAt),
        (cause: unknown) => handleFailure(ctx, cause, startedAt)
      );
    }
    return handleResolution(ctx, next, result, startedAt);
  };

  const effects =
    StageEffects.PARSES_IDENTITY | (mode === 'required' ? StageEffects.ENFORCES_AUTHN : StageEffects.NONE);

  return tagAuthMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects,
  });
}
