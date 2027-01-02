import { GUARD_DENY_STATUS_KEY, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';
import { afterAudit, assertMandatoryAuditConfig, computeDurationMs, emitAudit, readRequestId, tagAuthMiddleware } from './audit.js';
import {
  continueWithAmbientTenant,
  createAuthorityStage,
  type AuthorityStage,
  type ResolveAuthorityOptions,
} from './authority.js';
import { authorize, type AuthorizeOptions } from './authorize.js';
import {
  getAuth,
  rebindAuthForAmbientTenant,
  recordCrossTenantOptOut,
  setAuth,
} from './context.js';
import { readAmbientTenantBinding } from '@nextrush/stage-meta';
import { authConfigError, authRequiredError } from './errors.js';
import { createAuthenticateStage } from './provider.js';
import type {
  AuthAuditOptions,
  AuthenticatedAuthContext,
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
  TMeta extends object = Record<string, unknown>,
> {
  readonly provider: AuthProvider<TRole, TPermission, TMeta>;
  readonly authority?:
    | AuthorityResolver<TRole, TPermission, TMeta>
    | AuthorityResolverFn<TRole, TPermission, TMeta>;
  readonly defaults?: AuthDefaults<TRole, TPermission>;
}

export interface AuthOptionalOptions<
  TRole extends string = string,
  TPermission extends string = string,
> extends AuthAuditOptions {
  readonly name?: string;
  readonly crossTenantDenialMode?: AuthorizeOptions['crossTenantDenialMode'];
  readonly allowCrossTenantAmbient?: boolean;
  readonly extractRequestedScope?: ResolveAuthorityOptions<TRole, TPermission>['extractRequestedScope'];
}

export interface AuthProtectOptions<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> extends AuthAuditOptions {
  readonly name?: string;
  readonly evaluate?: PolicyEvaluator<TRole, TPermission, TMeta>;
  readonly timeoutMs?: number;
  readonly action?: string;
  readonly allowImpersonation?: boolean;
  readonly crossTenantDenialMode?: AuthorizeOptions['crossTenantDenialMode'];
  readonly allowCrossTenantAmbient?: boolean;
  readonly extractRequestedScope?: ResolveAuthorityOptions<TRole, TPermission>['extractRequestedScope'];
  readonly constraintValidation?: AuthorizeOptions['constraintValidation'];
  readonly reauthenticate?: boolean;
  readonly refreshAuthority?: boolean;
}

export interface AuthInstance<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> {
  readonly provider: AuthProvider<TRole, TPermission, TMeta>;
  readonly authority?:
    | AuthorityResolver<TRole, TPermission, TMeta>
    | AuthorityResolverFn<TRole, TPermission, TMeta>;
  optional(options?: AuthOptionalOptions<TRole, TPermission>): Middleware;
  protect(
    optionsOrEvaluator?:
      | PolicyEvaluator<TRole, TPermission, TMeta>
      | AuthProtectOptions<TRole, TPermission, TMeta>
  ): Middleware;
  protect(
    evaluator: PolicyEvaluator<TRole, TPermission, TMeta>,
    options: Omit<AuthProtectOptions<TRole, TPermission, TMeta>, 'evaluate'>
  ): Middleware;
}

const PROTECT_OPTION_KEYS = new Set<string>([
  'timeoutMs',
  'action',
  'allowImpersonation',
  'crossTenantDenialMode',
  'allowCrossTenantAmbient',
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
  TMeta extends object = Record<string, unknown>,
>(config: CreateAuthConfig<TRole, TPermission, TMeta>): AuthInstance<TRole, TPermission, TMeta> {
  const rawProvider: unknown = (config as Partial<CreateAuthConfig<TRole, TPermission, TMeta>> | undefined)?.provider;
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

      const name = options?.name ?? `auth:optional:${provider.name}`;
      const crossTenantDenialMode =
        options?.crossTenantDenialMode ?? defaults?.crossTenantDenialMode;
      const allowCrossTenantAmbient = options?.allowCrossTenantAmbient === true;

      const authnOptions = {
        ...audit,
        mode: 'optional',
        name,
        crossTenantDenialMode,
        allowCrossTenantAmbient,
      } as const;
      if (authority === undefined) return createAuthenticateStage(provider, authnOptions);

      const stage = createAuthorityStage(
        authority as AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>,
        {
          ...audit,
          crossTenantDenialMode,
          allowCrossTenantAmbient,
          extractRequestedScope: options?.extractRequestedScope ?? defaults?.extractRequestedScope,
        }
      );
      return createAuthenticateStage(provider, authnOptions, {
        authority: stage.run,
        afterStored: stage.middleware,
      });
    },

    protect(
      optionsOrEvaluator?:
        | PolicyEvaluator<TRole, TPermission, TMeta>
        | AuthProtectOptions<TRole, TPermission>,
      maybeOptions?: Omit<AuthProtectOptions<TRole, TPermission>, 'evaluate'>
    ): Middleware {
      let evaluator: PolicyEvaluator<TRole, TPermission> | undefined;
      let opts: AuthProtectOptions<TRole, TPermission>;
      if (maybeOptions !== undefined && optionsOrEvaluator !== undefined) {
        evaluator = optionsOrEvaluator as PolicyEvaluator<TRole, TPermission>;
        opts = maybeOptions;
      } else if (isPolicyEvaluator(optionsOrEvaluator as PolicyEvaluator<TRole, TPermission> | AuthProtectOptions<TRole, TPermission> | undefined)) {
        evaluator = optionsOrEvaluator as PolicyEvaluator<TRole, TPermission>;
        opts = {};
      } else {
        const protectOpts = optionsOrEvaluator as AuthProtectOptions<TRole, TPermission> | undefined;
        evaluator = protectOpts?.evaluate;
        opts = protectOpts ?? {};
      }
      const evaluatorName =
        typeof evaluator === 'object' && evaluator.name ? evaluator.name : undefined;

      const audit = mergeAudit(defaults, opts);
      assertMandatoryAuditConfig(audit);

      const reauthenticate = opts.reauthenticate === true;
      const refreshAuthority = opts.refreshAuthority === true;
      const crossTenantDenialMode = opts.crossTenantDenialMode ?? defaults?.crossTenantDenialMode;
      const allowCrossTenantAmbient = opts.allowCrossTenantAmbient === true;
      const onDecision = audit.onDecision;
      const mandatory = audit.mandatoryAudit === true;
      const minimize = audit.minimizeAuditIdentifiers === true;
      const clock = audit.clock ?? Date.now;

      const stage =
        authority !== undefined
          ? createAuthorityStage(
              authority as AuthorityResolver<TRole, TPermission> | AuthorityResolverFn<TRole, TPermission>,
              {
                ...audit,
                crossTenantDenialMode,
                allowCrossTenantAmbient,
                extractRequestedScope: opts.extractRequestedScope ?? defaults?.extractRequestedScope,
              }
            )
          : undefined;
      const authorityMw = stage?.middleware;

      const authzMw =
        evaluator !== undefined
          ? authorize(evaluator, {
              ...audit,
              timeoutMs: opts.timeoutMs ?? defaults?.timeoutMs,
              action: opts.action,
              allowImpersonation: opts.allowImpersonation ?? defaults?.allowImpersonation,
              crossTenantDenialMode,
              allowCrossTenantAmbient,
              constraintValidation: opts.constraintValidation ?? defaults?.constraintValidation,
            })
          : undefined;

      const runStage = stage?.run;
      const runAuthority: AuthorityStage<TRole, TPermission> | undefined =
        runStage !== undefined && authzMw !== undefined
          ? (ctx, next, pending) => runStage(ctx, () => Promise.resolve(authzMw(ctx, next)), pending)
          : runStage;
      const authnOptions = {
        ...audit,
        mode: 'required',
        crossTenantDenialMode,
        allowCrossTenantAmbient,
      } as const;
      const runAfterAuthn: Middleware = (ctx, next) => {
        if (runAuthority !== undefined) return runAuthority(ctx, next);
        return authzMw !== undefined ? authzMw(ctx, next) : next();
      };
      const chain = { authority: runAuthority, afterStored: runAfterAuthn };
      const authnMw = createAuthenticateStage(provider, authnOptions, chain);
      const authnReplaceMw = createAuthenticateStage(provider, { ...authnOptions, replace: true }, chain);

      const runReused = (
        ctx: Context,
        next: Next,
        existing: AuthenticatedAuthContext
      ): void | Promise<void> => {
        if (runAuthority !== undefined && (refreshAuthority || existing.authoritySource !== 'authority')) {
          return runAuthority(ctx, next);
        }
        const active =
          existing.grants !== undefined
            ? (() => {
                const rebound = rebindAuthForAmbientTenant(
                  existing,
                  readAmbientTenantBinding(ctx.state)
                );
                if (rebound !== existing) {
                  setAuth(ctx, rebound, { replace: true, allowCrossTenantAmbient });
                }
                return rebound;
              })()
            : existing;
        if (allowCrossTenantAmbient) {
          recordCrossTenantOptOut(ctx, active);
          return authzMw !== undefined ? authzMw(ctx, next) : next();
        }
        return continueWithAmbientTenant(ctx, active, next, authzMw, crossTenantDenialMode, audit);
      };

      const mw: Middleware = (ctx: Context, next: Next): void | Promise<void> => {
        const existing = getAuth(ctx);
        if (existing === undefined) {
          return authnMw(ctx, next);
        }
        if (existing.status === 'authenticated') {
          if (!reauthenticate && existing.provider === provider.name) {
            return runReused(ctx, next, existing);
          }
          return authnReplaceMw(ctx, next);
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
        return authnReplaceMw(ctx, next);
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
