import {
  AuthPolicy,
  Public,
  UseGuard,
  createParamDecorator,
  type CanActivate,
  type DualClassAndMethodDecorator,
  type GuardContext,
  type GuardFn,
  type RouteAuthPolicy,
  type RouteContext,
} from '@nextrush/class';

export { AuthPolicy, Public, type RouteAuthPolicy };
import { isThenable } from '@nextrush/http-codec/thenable';
import {
  GUARD_DENY_STATUS_KEY,
  GUARD_SKIP_ON_OPTIONAL_KEY,
  GUARD_SKIP_ON_PUBLIC_KEY,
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
import {
  requirePermission,
  requireRole,
  requireScope,
  type RolePermissionOptions,
} from './helpers.js';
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

export interface ClassAuthGuardOptionalOptions<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthOptionalOptions<TRole, TPermission> {
  readonly mode: 'optional';
  readonly skipOnPublic?: boolean;
}

export interface ClassAuthGuardProtectOptions<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthProtectOptions<TRole, TPermission> {
  readonly mode?: 'required';
  readonly skipOnPublic?: boolean;
}

export type ClassAuthGuardOptions<
  TRole extends string = string,
  TPermission extends string = string,
> =
  | PolicyEvaluator<TRole, TPermission>
  | ClassAuthGuardOptionalOptions<TRole, TPermission>
  | ClassAuthGuardProtectOptions<TRole, TPermission>;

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
  overrideEffects?: StageEffectsMask,
  skipOnPublic = false,
  skipOnOptional = false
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

  if (skipOnPublic) {
    Object.defineProperty(guard, GUARD_SKIP_ON_PUBLIC_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
  }
  if (skipOnOptional) {
    Object.defineProperty(guard, GUARD_SKIP_ON_OPTIONAL_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
  }

  // Own property only so isGuardClass() keeps treating this as a GuardFn with its name.
  Object.defineProperty(guard, 'canActivate', {
    value: guard,
    enumerable: false,
    configurable: true,
  });

  return guard as AuthClassGuard;
}

export function createAuthGuard<
  TRole extends string = string,
  TPermission extends string = string,
>(
  provider: AuthProvider<TRole, TPermission>,
  options?: AuthenticateOptions & { readonly skipOnPublic?: boolean }
): AuthClassGuard {
  const mw = authenticate(provider, options);
  return wrapMiddlewareAsGuard(
    mw,
    options?.name ?? `auth:${provider.name}`,
    401,
    undefined,
    options?.skipOnPublic !== false
  );
}

export function createAuthorityGuard<
  TRole extends string = string,
  TPermission extends string = string,
>(
  resolver: AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>,
  extractRequested?: ResolveAuthorityOptions<TRole, TPermission>['extractRequestedScope'],
  options?: Omit<ResolveAuthorityOptions<TRole, TPermission>, 'extractRequestedScope'>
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

export function createAuthorizeGuard<
  TRole extends string = string,
  TPermission extends string = string,
>(
  evaluator: PolicyEvaluator<TRole, TPermission>,
  options?: AuthorizeOptions
): AuthClassGuard {
  const mw = authorize(evaluator, options);
  const fallbackDeny: 403 | 404 = options?.crossTenantDenialMode === '404' ? 404 : 403;
  return wrapMiddlewareAsGuard(mw, options?.name ?? 'authorize', fallbackDeny);
}

function isAuthInstance<
  TRole extends string = string,
  TPermission extends string = string,
>(
  value: AuthInstance<TRole, TPermission> | CreateAuthConfig<TRole, TPermission>
): value is AuthInstance<TRole, TPermission> {
  return (
    typeof (value as { protect?: unknown }).protect === 'function' &&
    typeof (value as { optional?: unknown }).optional === 'function'
  );
}

function isOptionalGuardOptions<
  TRole extends string = string,
  TPermission extends string = string,
>(
  options: ClassAuthGuardOptions<TRole, TPermission> | undefined
): options is ClassAuthGuardOptionalOptions<TRole, TPermission> {
  return (
    typeof options === 'object' &&
    'mode' in options &&
    options.mode === 'optional'
  );
}

export function createClassAuthGuard<
  TRole extends string = string,
  TPermission extends string = string,
>(
  authOrConfig: AuthInstance<TRole, TPermission> | CreateAuthConfig<TRole, TPermission>,
  options?: ClassAuthGuardOptions<TRole, TPermission>
): AuthClassGuard {
  const auth = isAuthInstance(authOrConfig) ? authOrConfig : createAuth(authOrConfig);

  if (isOptionalGuardOptions(options)) {
    if ('evaluate' in options && options.evaluate !== undefined) {
      throw authConfigError(
        'createClassAuthGuard(): mode "optional" cannot be combined with evaluate'
      );
    }
    const mw = auth.optional(options);
    return wrapMiddlewareAsGuard(
      mw,
      options.name ?? `auth:optional:${auth.provider.name}`,
      401,
      undefined,
      options.skipOnPublic === true
    );
  }

  const skipOnPublic =
    typeof options === 'object' && 'skipOnPublic' in options
      ? options.skipOnPublic !== false
      : true;
  const mw = auth.protect(options);
  const effects = classifyStageEffects(mw);
  const fallbackDeny: 401 | 403 = (effects & StageEffects.ENFORCES_AUTHZ) !== 0 ? 403 : 401;
  const skipOnOptional = skipOnPublic && (effects & StageEffects.ENFORCES_AUTHZ) === 0;
  return wrapMiddlewareAsGuard(
    mw,
    `auth:protect:${auth.provider.name}`,
    fallbackDeny,
    undefined,
    skipOnPublic,
    skipOnOptional
  );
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

function composeDualDecorators(
  first: DualClassAndMethodDecorator,
  second: DualClassAndMethodDecorator
): DualClassAndMethodDecorator {
  return ((target: object, propertyKey?: string | symbol, descriptor?: PropertyDescriptor) => {
    (first as (...args: unknown[]) => unknown)(target, propertyKey, descriptor);
    (second as (...args: unknown[]) => unknown)(target, propertyKey, descriptor);
  }) as DualClassAndMethodDecorator;
}

export interface CreateClassAuthOptions<
  TRole extends string = string,
  TPermission extends string = string,
  TIdentity = AuthenticatedAuthContext<TRole, TPermission>,
  TMeta extends object = Record<string, unknown>,
> {
  readonly name?: string;
  readonly skipOnPublic?: boolean;
  readonly mapIdentity?: (
    auth: AuthenticatedAuthContext<TRole, TPermission, TMeta>,
    ctx: RouteContext | GuardContext
  ) => TIdentity;
}

export interface ClassAuthFacade<
  TRole extends string = string,
  TPermission extends string = string,
  TIdentity = AuthenticatedAuthContext<TRole, TPermission>,
  TMeta extends object = Record<string, unknown>,
> {
  readonly SessionGuard: AuthClassGuard;
  readonly OptionalGuard: AuthClassGuard;
  OptionalAuth(): DualClassAndMethodDecorator;
  RequirePermission(
    permissionOrPermissions: NoInfer<TPermission> | readonly NoInfer<TPermission>[],
    options?: RolePermissionOptions & AuthorizeOptions
  ): DualClassAndMethodDecorator;
  RequireRole(
    roleOrRoles: NoInfer<TRole> | readonly NoInfer<TRole>[],
    options?: RolePermissionOptions & AuthorizeOptions
  ): DualClassAndMethodDecorator;
  RequireScope(
    expected:
      | Partial<TenantScope<TMeta>>
      | ((
          ctx: Context,
          auth: AuthenticatedAuthContext<TRole, TPermission, TMeta>
        ) => Partial<TenantScope<TMeta>> | undefined),
    options?: AuthorizeOptions
  ): DualClassAndMethodDecorator;
  RequirePolicy(
    evaluator: PolicyEvaluator<TRole, TPermission, TMeta>,
    options?: AuthorizeOptions
  ): DualClassAndMethodDecorator;
  CurrentAuth(options?: CurrentAuthOptions): ParameterDecorator;
  CurrentIdentity(options?: CurrentAuthOptions): ParameterDecorator;
  CurrentScope(options?: CurrentScopeOptions): ParameterDecorator;
  getIdentity(ctx: RouteContext | GuardContext): TIdentity | undefined;
  requireIdentity(ctx: RouteContext | GuardContext): TIdentity;
  readonly Public: typeof Public;
  readonly AuthPolicy: typeof AuthPolicy;
}

export type InferIdentity<T> = T extends ClassAuthFacade<infer _R, infer _P, infer TId, infer _M>
  ? TId
  : never;

export type InferAuth<T> = T extends AuthInstance<infer TR, infer TP, infer TM>
  ? AuthenticatedAuthContext<TR, TP, TM>
  : T extends ClassAuthFacade<infer TR, infer TP, infer _TId, infer TM>
    ? AuthenticatedAuthContext<TR, TP, TM>
    : never;

export function createClassAuth<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
  TIdentity = AuthenticatedAuthContext<TRole, TPermission, TMeta>,
>(
  authOrConfig: AuthInstance<TRole, TPermission, TMeta> | CreateAuthConfig<TRole, TPermission, TMeta>,
  options?: CreateClassAuthOptions<TRole, TPermission, TIdentity, TMeta>
): ClassAuthFacade<TRole, TPermission, TIdentity, TMeta> {
  const auth = isAuthInstance(authOrConfig as AuthInstance<TRole, TPermission>)
    ? (authOrConfig as AuthInstance<TRole, TPermission, TMeta>)
    : createAuth<TRole, TPermission, TMeta>(authOrConfig);
  const baseName = options?.name ?? auth.provider.name;
  const SessionGuard = createClassAuthGuard(auth as unknown as AuthInstance<TRole, TPermission>, {
    name: `auth:session:${baseName}`,
    skipOnPublic: options?.skipOnPublic !== false,
  });
  const OptionalGuard = createClassAuthGuard(auth as unknown as AuthInstance<TRole, TPermission>, {
    mode: 'optional',
    name: `auth:optional:${baseName}`,
    skipOnPublic: options?.skipOnPublic !== false,
  });

  const identityCacheKey = Symbol(`nextrush.auth.identity.${baseName}`);
  const mapIdentity = options?.mapIdentity;

  const projectIdentity = (
    current: AuthenticatedAuthContext<TRole, TPermission, TMeta>,
    ctx: RouteContext | GuardContext
  ): TIdentity => {
    if (mapIdentity === undefined) {
      return current as unknown as TIdentity;
    }
    const state = ctx.state as Record<string | symbol, unknown>;
    const cached = state[identityCacheKey] as
      | { readonly auth: AuthenticatedAuthContext<TRole, TPermission, TMeta>; readonly value: TIdentity }
      | undefined;
    if (cached?.auth === current) {
      return cached.value;
    }
    const value = mapIdentity(current, ctx);
    Object.defineProperty(state, identityCacheKey, {
      value: { auth: current, value },
      enumerable: false,
      configurable: true,
    });
    return value;
  };

  const getIdentity = (ctx: RouteContext | GuardContext): TIdentity | undefined => {
    const current = getAuth<TRole, TPermission, TMeta>(ctx);
    if (current?.status !== 'authenticated') return undefined;
    return projectIdentity(current, ctx);
  };

  const requireIdentity = (ctx: RouteContext | GuardContext): TIdentity => {
    const current = requireAuth<TRole, TPermission, TMeta>(ctx);
    return projectIdentity(current, ctx);
  };

  const CurrentIdentity = createParamDecorator<CurrentAuthOptions | undefined>((paramOpts, ctx) =>
    paramOpts?.required === false ? getIdentity(ctx) : requireIdentity(ctx)
  );

  return Object.freeze<ClassAuthFacade<TRole, TPermission, TIdentity, TMeta>>({
    SessionGuard,
    OptionalGuard,
    OptionalAuth() {
      return composeDualDecorators(AuthPolicy('optional'), UseGuard(OptionalGuard));
    },
    RequirePermission(permissionOrPermissions, permOptions) {
      const evaluator = requirePermission<TPermission, TRole>(
        permissionOrPermissions,
        permOptions?.mode !== undefined ? { mode: permOptions.mode } : undefined
      );
      const label = Array.isArray(permissionOrPermissions)
        ? permissionOrPermissions.join(',')
        : String(permissionOrPermissions);
      return composeDualDecorators(
        AuthPolicy('authorized'),
        UseGuard(
          createAuthorizeGuard(evaluator, {
            ...permOptions,
            name: permOptions?.name ?? `permission:${label}`,
          })
        )
      );
    },
    RequireRole(roleOrRoles, roleOptions) {
      const evaluator = requireRole<TRole, TPermission>(
        roleOrRoles,
        roleOptions?.mode !== undefined ? { mode: roleOptions.mode } : undefined
      );
      const label = Array.isArray(roleOrRoles) ? roleOrRoles.join(',') : String(roleOrRoles);
      return composeDualDecorators(
        AuthPolicy('authorized'),
        UseGuard(
          createAuthorizeGuard(evaluator, {
            ...roleOptions,
            name: roleOptions?.name ?? `role:${label}`,
          })
        )
      );
    },
    RequireScope(expected, scopeOptions) {
      return composeDualDecorators(
        AuthPolicy('authorized'),
        UseGuard(
          createAuthorizeGuard(
            requireScope<TRole, TPermission>(expected as Parameters<typeof requireScope<TRole, TPermission>>[0]),
            {
              ...scopeOptions,
              name: scopeOptions?.name ?? 'scope',
            }
          )
        )
      );
    },
    RequirePolicy(evaluator, policyOptions) {
      return composeDualDecorators(
        AuthPolicy('authorized'),
        UseGuard(createAuthorizeGuard(evaluator as unknown as PolicyEvaluator<TRole, TPermission>, policyOptions))
      );
    },
    CurrentAuth,
    CurrentIdentity,
    CurrentScope,
    getIdentity,
    requireIdentity,
    Public,
    AuthPolicy,
  });
}
