import { GUARD_DENY_STATUS_KEY, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { afterAudit, assertMandatoryAuditConfig, computeDurationMs, emitAudit, readRequestId, tagAuthMiddleware } from './audit.js';
import { resolveAuthority, type ResolveAuthorityOptions } from './authority.js';
import { authorize, type AuthorizeOptions } from './authorize.js';
import { getAuth } from './context.js';
import { authConfigError, authRequiredError } from './errors.js';
import { authenticate } from './provider.js';
import type {
  AuthAuditOptions,
  AuthProvider,
  AuthorityResolver,
  AuthorityResolverFn,
  PolicyEvaluator,
} from './types.js';

export interface AuthDefaults<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthAuditOptions {
  readonly timeoutMs?: number;
  readonly crossTenantDenialMode?: AuthorizeOptions['crossTenantDenialMode'];
  readonly allowImpersonation?: boolean;
  readonly extractRequestedScope?: ResolveAuthorityOptions<TRole, TPermission>['extractRequestedScope'];
  readonly constraintValidation?: AuthorizeOptions['constraintValidation'];
}

export interface CreateAuthConfig<
  TRole extends string = string,
  TPermission extends string = string,
> {
  readonly provider: AuthProvider<TRole, TPermission>;
  readonly authority?: AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>;
  readonly defaults?: AuthDefaults<TRole, TPermission>;
}

export interface AuthOptionalOptions<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthAuditOptions {
  readonly name?: string;
  readonly extractRequestedScope?: ResolveAuthorityOptions<TRole, TPermission>['extractRequestedScope'];
}

export interface AuthProtectOptions<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthAuditOptions {
  readonly name?: string;
  readonly evaluate?: PolicyEvaluator<TRole, TPermission>;
  readonly timeoutMs?: number;
  readonly action?: string;
  readonly allowImpersonation?: boolean;
  readonly crossTenantDenialMode?: AuthorizeOptions['crossTenantDenialMode'];
  readonly extractRequestedScope?: ResolveAuthorityOptions<TRole, TPermission>['extractRequestedScope'];
  readonly constraintValidation?: AuthorizeOptions['constraintValidation'];
  readonly reauthenticate?: boolean;
  readonly refreshAuthority?: boolean;
}

export interface AuthInstance<
  TRole extends string = string,
  TPermission extends string = string,
> {
  readonly provider: AuthProvider<TRole, TPermission>;
  readonly authority?: AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>;
  optional(options?: AuthOptionalOptions<TRole, TPermission>): Middleware;
  protect(
    optionsOrEvaluator?: PolicyEvaluator<TRole, TPermission> | AuthProtectOptions<TRole, TPermission>
  ): Middleware;
  protect(
    evaluator: PolicyEvaluator<TRole, TPermission>,
    options: Omit<AuthProtectOptions<TRole, TPermission>, 'evaluate'>
  ): Middleware;
}

const PROTECT_OPTION_KEYS = new Set<string>([
  'timeoutMs',
  'action',
  'allowImpersonation',
  'crossTenantDenialMode',
  'extractRequestedScope',
  'constraintValidation',
  'reauthenticate',
  'refreshAuthority',
  'onDecision',
  'mandatoryAudit',
  'minimizeAuditIdentifiers',
  'hashIdentifier',
  'auditHashSalt',
  'clock',
]);

function isPolicyEvaluator<
  TRole extends string = string,
  TPermission extends string = string,
>(
  value: PolicyEvaluator<TRole, TPermission> | AuthProtectOptions<TRole, TPermission> | undefined
): value is PolicyEvaluator<TRole, TPermission> {
  if (value === undefined) return false;
  if (typeof value === 'function') return true;
  if (typeof (value as { evaluate?: unknown }).evaluate !== 'function') return false;
  return Object.keys(value).every((k) => !PROTECT_OPTION_KEYS.has(k));
}

function mergeAudit<
  TRole extends string = string,
  TPermission extends string = string,
>(
  defaults: AuthDefaults<TRole, TPermission> | undefined,
  overrides: AuthAuditOptions | undefined
): AuthAuditOptions {
  return {
    onDecision: overrides?.onDecision ?? defaults?.onDecision,
    // Route-level options must never downgrade defaults.mandatoryAudit: true.
    mandatoryAudit:
      defaults?.mandatoryAudit === true ? true : overrides?.mandatoryAudit,
    minimizeAuditIdentifiers:
      overrides?.minimizeAuditIdentifiers ?? defaults?.minimizeAuditIdentifiers,
    hashIdentifier: overrides?.hashIdentifier ?? defaults?.hashIdentifier,
    auditHashSalt: overrides?.auditHashSalt ?? defaults?.auditHashSalt,
    clock: overrides?.clock ?? defaults?.clock,
  };
}

export function createAuth<
  TRole extends string = string,
  TPermission extends string = string,
>(config: CreateAuthConfig<TRole, TPermission>): AuthInstance<TRole, TPermission> {
  const rawProvider: unknown = (config as Partial<CreateAuthConfig<TRole, TPermission>> | undefined)?.provider;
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

    optional(options?: AuthOptionalOptions<TRole, TPermission>): Middleware {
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
              crossTenantDenialMode: defaults?.crossTenantDenialMode,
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
        effects: StageEffects.PARSES_IDENTITY,
      });
    },

    protect(
      optionsOrEvaluator?:
        | PolicyEvaluator<TRole, TPermission>
        | AuthProtectOptions<TRole, TPermission>,
      maybeOptions?: Omit<AuthProtectOptions<TRole, TPermission>, 'evaluate'>
    ): Middleware {
      let evaluator: PolicyEvaluator<TRole, TPermission> | undefined;
      let opts: AuthProtectOptions<TRole, TPermission>;
      if (maybeOptions !== undefined && optionsOrEvaluator !== undefined) {
        evaluator = optionsOrEvaluator as PolicyEvaluator<TRole, TPermission>;
        opts = maybeOptions;
      } else if (isPolicyEvaluator(optionsOrEvaluator)) {
        evaluator = optionsOrEvaluator;
        opts = {};
      } else {
        evaluator = optionsOrEvaluator?.evaluate;
        opts = optionsOrEvaluator ?? {};
      }
      const evaluatorName =
        typeof evaluator === 'object' && evaluator.name ? evaluator.name : undefined;

      const audit = mergeAudit(defaults, opts);
      assertMandatoryAuditConfig(audit);

      const reauthenticate = opts.reauthenticate === true;
      const refreshAuthority = opts.refreshAuthority === true;
      const crossTenantDenialMode = opts.crossTenantDenialMode ?? defaults?.crossTenantDenialMode;
      const onDecision = audit.onDecision;
      const mandatory = audit.mandatoryAudit === true;
      const minimize = audit.minimizeAuditIdentifiers === true;
      const clock = audit.clock ?? Date.now;

      const authnMw = authenticate(provider, {
        ...audit,
        mode: 'required',
      });
      const authnReplaceMw = authenticate(provider, {
        ...audit,
        mode: 'required',
        replace: true,
      });

      const authorityMw =
        authority !== undefined
          ? resolveAuthority(authority, {
              ...audit,
              crossTenantDenialMode,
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
              crossTenantDenialMode,
              constraintValidation: opts.constraintValidation ?? defaults?.constraintValidation,
            })
          : undefined;

      const runAfterAuthn = (ctx: Context, next: Next, needsAuthority: boolean): void | Promise<void> => {
        if (authorityMw !== undefined && needsAuthority) {
          return authorityMw(ctx, () =>
            authzMw !== undefined ? Promise.resolve(authzMw(ctx, next)) : next()
          );
        }
        return authzMw !== undefined ? authzMw(ctx, next) : next();
      };

      const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
        const existing = getAuth(ctx);
        if (existing === undefined) {
          return authnMw(ctx, () => runAfterAuthn(ctx, next, true) as Promise<void>);
        }
        if (existing.status === 'authenticated') {
          if (!reauthenticate && existing.provider === provider.name) {
            const needsAuthority =
              refreshAuthority || existing.authoritySource !== 'authority';
            return runAfterAuthn(ctx, next, needsAuthority);
          }
          return authnReplaceMw(ctx, () => runAfterAuthn(ctx, next, true) as Promise<void>);
        }
        if (!reauthenticate && existing.provider === provider.name) {
          const startedAt = onDecision !== undefined ? clock() : 0;
          const err = authRequiredError(existing.reason ?? 'Authentication required');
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
              reason: existing.reason,
              httpStatus: err.status,
              provider: provider.name,
              method: ctx.method,
              path: ctx.path,
              requestId: readRequestId(ctx),
            },
            minimize,
            audit
          );
          return afterAudit(auditResult, () => {
            throw err;
          });
        }
        return authnReplaceMw(ctx, () => runAfterAuthn(ctx, next, true) as Promise<void>);
      };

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

      const authzDeny =
        authzMw !== undefined
          ? (authzMw as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]
          : undefined;
      const authorityDeny =
        authorityMw !== undefined
          ? (authorityMw as unknown as Record<symbol, unknown>)[GUARD_DENY_STATUS_KEY]
          : undefined;
      if (authzDeny === 404 || authorityDeny === 404) {
        (tagged as unknown as Record<symbol, number>)[GUARD_DENY_STATUS_KEY] = 404;
      }

      return tagged;
    },
  };
}
