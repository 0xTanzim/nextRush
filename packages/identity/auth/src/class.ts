import {
  createParamDecorator,
  type CanActivate,
  type GuardContext,
  type GuardFn,
} from '@nextrush/class';
import { isThenable } from '@nextrush/http-codec/thenable';
import {
  GUARD_DENY_STATUS_KEY,
  MIDDLEWARE_NAME_KEY,
  StageEffects,
  StageKind,
  classifyStageEffects,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Next, StageEffectsMask } from '@nextrush/types';
import { tagAuthMiddleware } from './audit.js';
import { resolveAuthority, type ResolveAuthorityOptions } from './authority.js';
import { authorize, type AuthorizeOptions } from './authorize.js';
import { getAuth, requireAuth } from './context.js';
import { authConfigError, authScopeDeniedError } from './errors.js';
import {
  createAuth,
  type AuthInstance,
  type AuthOptionalOptions,
  type AuthProtectOptions,
  type CreateAuthConfig,
} from './facade.js';
import { authenticate, type AuthenticateOptions } from './provider.js';
import type {
  AuthProvider,
  AuthenticatedAuthContext,
  AuthorityResolver,
  AuthorityResolverFn,
  PolicyEvaluator,
  TenantScope,
} from './types.js';

export type AuthClassGuard = GuardFn & CanActivate;

export interface CurrentAuthOptions {
  readonly required?: boolean;
}

export interface CurrentScopeOptions {
  readonly required?: boolean;
}

export interface ClassAuthGuardOptionalOptions extends AuthOptionalOptions {
  readonly mode: 'optional';
}

export interface ClassAuthGuardProtectOptions extends AuthProtectOptions {
  readonly mode?: 'required';
}

export type ClassAuthGuardOptions =
  | PolicyEvaluator
  | ClassAuthGuardOptionalOptions
  | ClassAuthGuardProtectOptions;

function readDenyStatus(
  mw: Middleware,
  fallback: 401 | 403 | 404
): 401 | 403 | 404 {
  const raw = (mw as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY];
  if (raw === 401 || raw === 403 || raw === 404) {
    return raw;
  }
  return fallback;
}

function readMiddlewareName(mw: Middleware, fallback: string): string {
  const raw = (mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY];
  return typeof raw === 'string' && raw.length > 0 ? raw : fallback;
}

function wrapMiddlewareAsGuard(
  mw: Middleware,
  fallbackName: string,
  fallbackDenyStatus: 401 | 403 | 404,
  overrideEffects?: StageEffectsMask
): AuthClassGuard {
  const name = readMiddlewareName(mw, fallbackName);
  const effects = overrideEffects ?? classifyStageEffects(mw);
  const denyStatus = readDenyStatus(mw, fallbackDenyStatus);

  const guard: GuardFn = (guardCtx: GuardContext): boolean | Promise<boolean> => {
    let allowed = false;
    const next = ((): void => {
      allowed = true;
    }) as unknown as Next;
    const result = mw(guardCtx as unknown as Context, next);
    if (isThenable(result)) {
      return Promise.resolve(result).then(() => allowed);
    }
    return allowed;
  };

  Object.defineProperty(guard, 'name', {
    value: name,
    configurable: true,
  });

  tagAuthMiddleware(guard as unknown as Middleware, {
    name,
    category: 'auth',
    kind: StageKind.GUARD,
    effects,
  });

  Object.defineProperty(guard, GUARD_DENY_STATUS_KEY, {
    value: denyStatus,
    enumerable: false,
    configurable: true,
  });

  // Own property only so isGuardClass() keeps treating this as a GuardFn with its name.
  Object.defineProperty(guard, 'canActivate', {
    value: guard,
    enumerable: false,
    configurable: true,
  });

  return guard as AuthClassGuard;
}

export function createAuthGuard(
  provider: AuthProvider,
  options?: AuthenticateOptions
): AuthClassGuard {
  const mw = authenticate(provider, options);
  return wrapMiddlewareAsGuard(mw, options?.name ?? `auth:${provider.name}`, 401);
}

export function createAuthorityGuard(
  resolver: AuthorityResolver | AuthorityResolverFn,
  extractRequested?: ResolveAuthorityOptions['extractRequestedScope'],
  options?: Omit<ResolveAuthorityOptions, 'extractRequestedScope'>
): AuthClassGuard {
  const mw = resolveAuthority(
    resolver,
    extractRequested !== undefined
      ? { ...options, extractRequestedScope: extractRequested }
      : options
  );
  return wrapMiddlewareAsGuard(
    mw,
    options?.name ?? 'authority',
    403,
    StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHZ
  );
}

export function createAuthorizeGuard(
  evaluator: PolicyEvaluator,
  options?: AuthorizeOptions
): AuthClassGuard {
  const mw = authorize(evaluator, options);
  const fallbackDeny: 403 | 404 = options?.crossTenantDenialMode === '404' ? 404 : 403;
  return wrapMiddlewareAsGuard(mw, options?.name ?? 'authorize', fallbackDeny);
}

function isAuthInstance(value: AuthInstance | CreateAuthConfig): value is AuthInstance {
  return (
    typeof (value as { protect?: unknown }).protect === 'function' &&
    typeof (value as { optional?: unknown }).optional === 'function'
  );
}

function isOptionalGuardOptions(
  options: ClassAuthGuardOptions | undefined
): options is ClassAuthGuardOptionalOptions {
  return (
    typeof options === 'object' &&
    'mode' in options &&
    options.mode === 'optional'
  );
}

export function createClassAuthGuard(
  authOrConfig: AuthInstance | CreateAuthConfig,
  options?: ClassAuthGuardOptions
): AuthClassGuard {
  const auth = isAuthInstance(authOrConfig) ? authOrConfig : createAuth(authOrConfig);

  if (isOptionalGuardOptions(options)) {
    if ('evaluate' in options && options.evaluate !== undefined) {
      throw authConfigError(
        'createClassAuthGuard(): mode "optional" cannot be combined with evaluate'
      );
    }
    const mw = auth.optional(options);
    return wrapMiddlewareAsGuard(mw, options.name ?? `auth:optional:${auth.provider.name}`, 401);
  }

  const mw = auth.protect(options);
  const effects = classifyStageEffects(mw);
  const fallbackDeny: 401 | 403 = (effects & StageEffects.ENFORCES_AUTHZ) !== 0 ? 403 : 401;
  return wrapMiddlewareAsGuard(mw, `auth:protect:${auth.provider.name}`, fallbackDeny);
}

export const CurrentAuth = createParamDecorator<CurrentAuthOptions | undefined>((options, ctx) =>
  options?.required === false ? getAuth(ctx) : requireAuth(ctx)
);

export const CurrentScope = createParamDecorator<CurrentScopeOptions | undefined>((options, ctx) => {
  if (options?.required === false) {
    const auth = getAuth(ctx);
    return auth?.status === 'authenticated' ? auth.scope : undefined;
  }
  const auth: AuthenticatedAuthContext = requireAuth(ctx);
  if (auth.scope === undefined) {
    throw authScopeDeniedError('Authenticated context has no canonical tenant scope');
  }
  const scope: TenantScope = auth.scope;
  return scope;
});
