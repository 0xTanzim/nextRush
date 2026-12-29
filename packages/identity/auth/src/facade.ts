import { defineMiddleware, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { assertMandatoryAuditConfig } from './audit.js';
import { resolveAuthority, type ResolveAuthorityOptions } from './authority.js';
import { authorize, type AuthorizeOptions } from './authorize.js';
import { getAuth } from './context.js';
import { authConfigError } from './errors.js';
import { authenticate } from './provider.js';
import type {
  AuthAuditOptions,
  AuthProvider,
  AuthorityResolver,
  AuthorityResolverFn,
  PolicyEvaluator,
} from './types.js';

export interface AuthDefaults extends AuthAuditOptions {
  readonly timeoutMs?: number;
  readonly crossTenantDenialMode?: AuthorizeOptions['crossTenantDenialMode'];
  readonly allowImpersonation?: boolean;
  readonly extractRequestedScope?: ResolveAuthorityOptions['extractRequestedScope'];
  readonly constraintValidation?: AuthorizeOptions['constraintValidation'];
}

export interface CreateAuthConfig {
  readonly provider: AuthProvider;
  readonly authority?: AuthorityResolver | AuthorityResolverFn;
  readonly defaults?: AuthDefaults;
}

export interface AuthOptionalOptions extends AuthAuditOptions {
  readonly name?: string;
  readonly extractRequestedScope?: ResolveAuthorityOptions['extractRequestedScope'];
}

export interface AuthProtectOptions extends AuthAuditOptions {
  readonly name?: string;
  readonly evaluate?: PolicyEvaluator;
  readonly timeoutMs?: number;
  readonly action?: string;
  readonly allowImpersonation?: boolean;
  readonly crossTenantDenialMode?: AuthorizeOptions['crossTenantDenialMode'];
  readonly extractRequestedScope?: ResolveAuthorityOptions['extractRequestedScope'];
  readonly constraintValidation?: AuthorizeOptions['constraintValidation'];
}

export interface AuthInstance {
  readonly provider: AuthProvider;
  readonly authority?: AuthorityResolver | AuthorityResolverFn;
  optional(options?: AuthOptionalOptions): Middleware;
  protect(optionsOrEvaluator?: PolicyEvaluator | AuthProtectOptions): Middleware;
}

function isPolicyEvaluator(
  value: PolicyEvaluator | AuthProtectOptions | undefined
): value is PolicyEvaluator {
  if (value === undefined) return false;
  if (typeof value === 'function') return true;
  return typeof (value as { evaluate?: unknown }).evaluate === 'function' && Object.keys(value).every((k) => k === 'evaluate' || k === 'name');
}

function mergeAudit(
  defaults: AuthDefaults | undefined,
  overrides: AuthAuditOptions | undefined
): AuthAuditOptions {
  return {
    onDecision: overrides?.onDecision ?? defaults?.onDecision,
    mandatoryAudit: overrides?.mandatoryAudit ?? defaults?.mandatoryAudit,
    minimizeAuditIdentifiers:
      overrides?.minimizeAuditIdentifiers ?? defaults?.minimizeAuditIdentifiers,
    clock: overrides?.clock ?? defaults?.clock,
  };
}

export function createAuth(config: CreateAuthConfig): AuthInstance {
  const rawProvider: unknown = (config as Partial<CreateAuthConfig> | undefined)?.provider;
  if (
    typeof rawProvider !== 'object' ||
    rawProvider === null ||
    typeof (rawProvider as { authenticate?: unknown }).authenticate !== 'function'
  ) {
    throw authConfigError('createAuth() requires a valid provider');
  }
  const defaults = config.defaults;
  assertMandatoryAuditConfig(defaults);

  const { provider, authority } = config;

  return {
    provider,
    authority,

    optional(options?: AuthOptionalOptions): Middleware {
      const audit = mergeAudit(defaults, options);
      assertMandatoryAuditConfig(audit);

      const authnMw = authenticate(provider, {
        ...audit,
        mode: 'optional',
        name: options?.name ?? `auth:optional:${provider.name}`,
      });

      const authorityMw =
        authority !== undefined
          ? resolveAuthority(authority, {
              ...audit,
              extractRequestedScope:
                options?.extractRequestedScope ?? defaults?.extractRequestedScope,
            })
          : undefined;

      if (authorityMw === undefined) {
        return authnMw;
      }

      const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> =>
        authnMw(ctx, () => {
          if (getAuth(ctx)?.status === 'authenticated') {
            return authorityMw(ctx, next) as Promise<void>;
          }
          return next();
        });

      return defineMiddleware(mw, {
        name: options?.name ?? `auth:optional:${provider.name}`,
        category: 'auth',
        kind: StageKind.GUARD,
        effects: StageEffects.PARSES_IDENTITY,
      });
    },

    protect(optionsOrEvaluator?: PolicyEvaluator | AuthProtectOptions): Middleware {
      const evaluator = isPolicyEvaluator(optionsOrEvaluator)
        ? optionsOrEvaluator
        : optionsOrEvaluator?.evaluate;
      const opts: AuthProtectOptions = isPolicyEvaluator(optionsOrEvaluator)
        ? {}
        : (optionsOrEvaluator ?? {});

      const audit = mergeAudit(defaults, opts);
      assertMandatoryAuditConfig(audit);

      const authnMw = authenticate(provider, {
        ...audit,
        mode: 'required',
      });

      const authorityMw =
        authority !== undefined
          ? resolveAuthority(authority, {
              ...audit,
              extractRequestedScope: opts.extractRequestedScope ?? defaults?.extractRequestedScope,
            })
          : undefined;

      const authzMw =
        evaluator !== undefined
          ? authorize(evaluator, {
              ...audit,
              timeoutMs: opts.timeoutMs ?? defaults?.timeoutMs,
              action: opts.action,
              allowImpersonation: opts.allowImpersonation ?? defaults?.allowImpersonation,
              crossTenantDenialMode:
                opts.crossTenantDenialMode ?? defaults?.crossTenantDenialMode,
              constraintValidation: opts.constraintValidation ?? defaults?.constraintValidation,
            })
          : undefined;

      const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> =>
        authnMw(ctx, () => {
          if (authorityMw !== undefined) {
            return authorityMw(ctx, () =>
              authzMw !== undefined ? (authzMw(ctx, next) as Promise<void>) : next()
            ) as Promise<void>;
          }
          return authzMw !== undefined ? (authzMw(ctx, next) as Promise<void>) : next();
        });

      const effects =
        StageEffects.PARSES_IDENTITY |
        StageEffects.ENFORCES_AUTHN |
        (authorityMw !== undefined || authzMw !== undefined ? StageEffects.ENFORCES_AUTHZ : StageEffects.NONE);

      return defineMiddleware(mw, {
        name: opts.name ?? `auth:protect:${provider.name}`,
        category: 'auth',
        kind: StageKind.GUARD,
        effects,
      });
    },
  };
}
