import { GUARD_DENY_STATUS_KEY, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { assertMandatoryAuditConfig, tagAuthMiddleware } from './audit.js';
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

const PROTECT_OPTION_KEYS = new Set<string>([
  'timeoutMs',
  'action',
  'allowImpersonation',
  'crossTenantDenialMode',
  'extractRequestedScope',
  'constraintValidation',
  'onDecision',
  'mandatoryAudit',
  'minimizeAuditIdentifiers',
  'clock',
]);

function isPolicyEvaluator(
  value: PolicyEvaluator | AuthProtectOptions | undefined
): value is PolicyEvaluator {
  if (value === undefined) return false;
  if (typeof value === 'function') return true;
  if (typeof (value as { evaluate?: unknown }).evaluate !== 'function') return false;
  return Object.keys(value).every((k) => !PROTECT_OPTION_KEYS.has(k));
}

function mergeAudit(
  defaults: AuthDefaults | undefined,
  overrides: AuthAuditOptions | undefined
): AuthAuditOptions {
  return {
    onDecision: overrides?.onDecision ?? defaults?.onDecision,
    // Route-level options must never downgrade defaults.mandatoryAudit: true.
    mandatoryAudit:
      defaults?.mandatoryAudit === true ? true : overrides?.mandatoryAudit,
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

      return tagAuthMiddleware(mw, {
        name: options?.name ?? `auth:optional:${provider.name}`,
        category: 'auth',
        kind: StageKind.GUARD,
        effects: StageEffects.PARSES_IDENTITY | StageEffects.ENFORCES_AUTHZ,
      });
    },

    protect(optionsOrEvaluator?: PolicyEvaluator | AuthProtectOptions): Middleware {
      const passedEvaluator = isPolicyEvaluator(optionsOrEvaluator);
      const evaluator = passedEvaluator
        ? optionsOrEvaluator
        : optionsOrEvaluator?.evaluate;
      const opts: AuthProtectOptions = passedEvaluator
        ? {}
        : (optionsOrEvaluator ?? {});
      const evaluatorName =
        typeof evaluator === 'object' && evaluator.name ? evaluator.name : undefined;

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

      const tagged = tagAuthMiddleware(mw, {
        name:
          opts.name ??
          (evaluatorName !== undefined
            ? `auth:protect:${provider.name}:${evaluatorName}`
            : `auth:protect:${provider.name}`),
        category: 'auth',
        kind: StageKind.GUARD,
        effects,
      });

      if (authzMw !== undefined) {
        const denyStatus = (authzMw as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY];
        if (typeof denyStatus === 'number') {
          (tagged as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = denyStatus;
        }
      }

      return tagged;
    },
  };
}
