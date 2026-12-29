import { isThenable } from '@nextrush/http-codec/thenable';
import { defineMiddleware, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { assertMandatoryAuditConfig, emitAudit } from './audit.js';
import { setAuth } from './context.js';
import {
  AuthError,
  authConfigError,
  authInvalidCredentialsError,
  authProviderFailedError,
  authRequiredError,
} from './errors.js';
import type {
  AuthAuditOptions,
  AuthMode,
  AuthProvider,
  AuthResolution,
} from './types.js';

export interface ComposeProvidersOptions {
  readonly name?: string;
  readonly selectProvider?: (ctx: Context) => AuthProvider | string | undefined;
}

export interface AuthenticateOptions extends AuthAuditOptions {
  readonly name?: string;
  readonly mode?: AuthMode;
  readonly replace?: boolean;
}

function attachProviderName(res: AuthResolution, providerName: string): AuthResolution {
  if (res.status === 'authenticated') {
    if (res.auth.provider) return res;
    return { status: 'authenticated', auth: { ...res.auth, provider: providerName } };
  }
  if (res.provider !== undefined) return res;
  return { ...res, provider: providerName };
}

function runProviderSequence(
  providers: readonly AuthProvider[],
  index: number,
  ctx: Context,
  signal?: AbortSignal
): AuthResolution | Promise<AuthResolution> {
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

export function composeProviders(
  providers: readonly AuthProvider[],
  options?: ComposeProvidersOptions
): AuthProvider {
  const rawProviders: unknown = providers;
  if (!Array.isArray(rawProviders) || rawProviders.length === 0) {
    throw authConfigError('composeProviders() requires at least one AuthProvider');
  }
  const snapshot: readonly AuthProvider[] = Object.freeze([...providers]);
  const byName = new Map<string, AuthProvider>();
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
    authenticate(ctx: Context, signal?: AbortSignal): AuthResolution | Promise<AuthResolution> {
      if (selectProvider !== undefined) {
        const selected = selectProvider(ctx);
        if (selected !== undefined) {
          const target = typeof selected === 'string' ? byName.get(selected) : selected;
          if (target === undefined) {
            const selectedName = typeof selected === 'string' ? selected : 'unknown';
            return {
              status: 'unauthenticated',
              code: 'AUTH_INVALID_CREDENTIALS',
              statusCode: 401,
              reason: `Unknown auth provider "${selectedName}"`,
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

function afterAudit(
  auditResult: void | Promise<void>,
  thenFn: () => void | Promise<void>
): void | Promise<void> {
  if (isThenable(auditResult)) {
    return Promise.resolve(auditResult).then(thenFn);
  }
  return thenFn();
}

export function authenticate(
  provider: AuthProvider,
  options?: AuthenticateOptions
): Middleware {
  if (typeof (provider as AuthProvider | undefined)?.authenticate !== 'function') {
    throw authConfigError('authenticate() requires a valid AuthProvider');
  }
  assertMandatoryAuditConfig(options);

  const mode: AuthMode = options?.mode ?? 'required';
  const replace = options?.replace === true;
  const onDecision = options?.onDecision;
  const mandatory = options?.mandatoryAudit === true;
  const minimize = options?.minimizeAuditIdentifiers === true;
  const clock = options?.clock ?? Date.now;
  const name = options?.name ?? `auth:${provider.name}:${mode}`;

  const handleResolution = (
    ctx: Context,
    next: Next,
    raw: AuthResolution
  ): void | Promise<void> => {
    const res = attachProviderName(raw, provider.name);
    if (res.status === 'authenticated') {
      const stored = setAuth(ctx, res.auth, { replace });
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: clock(),
          stage: 'authenticate',
          decision: 'allow',
          reasonCode: 'AUTH_AUTHENTICATED',
          httpStatus: 200,
          provider: stored.provider,
          method: ctx.method,
          path: ctx.path,
          principalId: stored.principal.id,
          tenantId: stored.scope?.tenantId,
          sessionId: stored.sessionId,
          impersonatorId: stored.impersonation?.actorId,
        },
        minimize
      );
      return afterAudit(auditResult, () => next());
    }

    if (res.status === 'unauthenticated') {
      const err = authInvalidCredentialsError(res.reason ?? 'Invalid or expired credentials', {
        status: res.statusCode ?? 401,
        code: res.code ?? 'AUTH_INVALID_CREDENTIALS',
        fix: res.fix,
        cause: res.cause,
      });
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: clock(),
          stage: 'authenticate',
          decision: 'deny',
          reasonCode: err.code,
          reason: res.reason,
          httpStatus: err.status,
          provider: res.provider ?? provider.name,
          method: ctx.method,
          path: ctx.path,
        },
        minimize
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
      const auditResult = emitAudit(
        onDecision,
        mandatory,
        {
          timestamp: clock(),
          stage: 'authenticate',
          decision: 'abstain',
          reasonCode: 'AUTH_ABSTAIN',
          reason: res.reason,
          httpStatus: 200,
          provider: res.provider ?? provider.name,
          method: ctx.method,
          path: ctx.path,
        },
        minimize
      );
      return afterAudit(auditResult, () => next());
    }

    const err = authRequiredError(res.reason ?? 'Authentication required');
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: clock(),
        stage: 'authenticate',
        decision: 'deny',
        reasonCode: err.code,
        reason: res.reason,
        httpStatus: err.status,
        provider: res.provider ?? provider.name,
        method: ctx.method,
        path: ctx.path,
      },
      minimize
    );
    return afterAudit(auditResult, () => {
      throw err;
    });
  };

  const handleFailure = (ctx: Context, cause: unknown): void | Promise<void> => {
    const err = cause instanceof AuthError ? cause : authProviderFailedError(undefined, { cause });
    const auditResult = emitAudit(
      onDecision,
      mandatory,
      {
        timestamp: clock(),
        stage: 'authenticate',
        decision: 'error',
        reasonCode: err.code,
        httpStatus: err.status,
        provider: provider.name,
        method: ctx.method,
        path: ctx.path,
      },
      minimize
    );
    return afterAudit(auditResult, () => {
      throw err;
    });
  };

  const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
    let result: AuthResolution | Promise<AuthResolution>;
    try {
      result = provider.authenticate(ctx, ctx.signal);
    } catch (cause) {
      return handleFailure(ctx, cause);
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (resolved) => handleResolution(ctx, next, resolved),
        (cause: unknown) => handleFailure(ctx, cause)
      );
    }
    return handleResolution(ctx, next, result);
  };

  const effects =
    StageEffects.PARSES_IDENTITY | (mode === 'required' ? StageEffects.ENFORCES_AUTHN : StageEffects.NONE);

  return defineMiddleware(mw, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects,
  });
}
