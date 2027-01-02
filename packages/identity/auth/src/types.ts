import type { Context, ScopedGrant, ScopedGrantInput, ScopeNode } from '@nextrush/types';

export type { ScopedGrant, ScopedGrantInput, ScopeNode };

export interface StateCarrier {
  readonly state: Record<string | symbol, unknown>;
}

export type AuthMethod = 'bearer' | 'cookie' | 'api-key' | 'session' | 'custom' | (string & {});

export type AuthMode = 'required' | 'optional';

export type CrossTenantDenialMode = '403' | '404';

export interface Principal<
  TRole extends string = string,
  TPermission extends string = string,
> {
  readonly id: string;
  readonly type?: string;
  readonly provider?: string;
  readonly email?: string;
  readonly name?: string;
  readonly roles: readonly TRole[];
  readonly permissions: readonly TPermission[];
  readonly claims: Readonly<Record<string, unknown>>;
}

export interface TenantScope<
  TMeta extends object = Record<string, unknown>,
> {
  readonly tenantId: string;
  readonly path?: readonly ScopeNode[];
  readonly metadata?: Readonly<TMeta>;
  readonly data?: never;
  readonly region?: never;
  readonly cell?: never;
  readonly version?: never;
}

export interface ImpersonationContext {
  readonly actorId: string;
  readonly reason: string;
  readonly expiresAt: number;
  readonly allowedActions: readonly string[];
  readonly sessionId?: string;
  readonly ticketId?: string;
}

export interface AuthenticatedAuthContext<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> {
  readonly status: 'authenticated';
  readonly authenticated: true;
  readonly principal: Principal<TRole, TPermission>;
  readonly provider: string;
  readonly method?: AuthMethod;
  readonly sessionId?: string;
  readonly scope?: TenantScope<TMeta>;
  readonly grants?: readonly ScopedGrant<TRole, TPermission>[];
  readonly roles: readonly TRole[];
  readonly permissions: readonly TPermission[];
  readonly entitlements?: readonly string[];
  readonly authoritySource?: 'token' | 'authority';
  readonly authorityVersion?: string | number;
  readonly impersonation?: ImpersonationContext;
  readonly expiresAt?: number;
  readonly issuedAt?: number;
  readonly raw?: unknown;
}

export interface UnauthenticatedAuthContext {
  readonly status: 'unauthenticated';
  readonly authenticated: false;
  readonly reason?: string;
  readonly provider?: string;
}

export type AuthContext<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> = AuthenticatedAuthContext<TRole, TPermission, TMeta> | UnauthenticatedAuthContext;

export type AuthenticatedAuth<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> = AuthenticatedAuthContext<TRole, TPermission, TMeta>;

export type AuthResolution<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> =
  | { readonly status: 'authenticated'; readonly auth: AuthenticatedAuthContext<TRole, TPermission, TMeta> }
  | {
      readonly status: 'unauthenticated';
      readonly reason?: string;
      readonly code?: string;
      readonly statusCode?: number;
      readonly fix?: string;
      readonly cause?: unknown;
      readonly provider?: string;
    }
  | {
      readonly status: 'abstain';
      readonly reason?: string;
      readonly provider?: string;
    };

export interface AuthProvider<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> {
  readonly name: string;
  authenticate(
    ctx: Context,
    signal?: AbortSignal
  ): AuthResolution<TRole, TPermission, TMeta> | Promise<AuthResolution<TRole, TPermission, TMeta>>;
}

export type ScopeConstraintOp = 'eq' | 'neq' | 'in' | 'not_in' | 'exists';

export interface ScopeConstraint {
  readonly field: string;
  readonly op: ScopeConstraintOp;
  readonly value?: unknown;
}

export interface ScopeConstraintValidationOptions {
  readonly allowedFields: readonly string[] | ReadonlySet<string>;
  readonly allowedOps?: readonly ScopeConstraintOp[] | ReadonlySet<ScopeConstraintOp>;
  readonly tenantId?: string;
  readonly pathFieldMap?: Readonly<Record<string, string>>;
}

export type AuthorityResolution<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> =
  | {
      readonly status: 'active';
      readonly scope?: TenantScope<TMeta>;
      readonly grants?: readonly ScopedGrantInput<TRole, TPermission>[];
      readonly roles?: readonly TRole[];
      readonly permissions?: readonly TPermission[];
      readonly entitlements?: readonly string[];
      readonly authorityVersion?: string | number;
      readonly claims?: Readonly<Record<string, unknown>>;
    }
  | {
      readonly status: 'inactive';
      readonly reason?: string;
      readonly code?: string;
      readonly statusCode?: number;
    }
  | {
      readonly status: 'not_member';
      readonly reason?: string;
      readonly code?: string;
      readonly statusCode?: number;
    };

export interface AuthorityRequest<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> {
  readonly ctx: Context;
  readonly auth: AuthenticatedAuthContext<TRole, TPermission, TMeta>;
  readonly requested?: Partial<TenantScope<TMeta>>;
  readonly signal?: AbortSignal;
}

export type AuthorityResolverFn<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> = (
  request: AuthorityRequest<TRole, TPermission, TMeta>
) => AuthorityResolution<TRole, TPermission, TMeta> | Promise<AuthorityResolution<TRole, TPermission, TMeta>>;

export interface AuthorityResolver<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> {
  readonly name?: string;
  resolve: AuthorityResolverFn<TRole, TPermission, TMeta>;
}

export type AuthorizationDecision =
  | boolean
  | {
      readonly allow: boolean;
      readonly reasonCode?: string;
      readonly reason?: string;
      readonly constraints?: readonly ScopeConstraint[];
      readonly crossTenant?: boolean;
      readonly details?: Readonly<Record<string, unknown>>;
    };

export type PolicyEvaluatorFn<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> = (
  ctx: Context,
  auth: AuthenticatedAuthContext<TRole, TPermission, TMeta>,
  signal: AbortSignal
) => AuthorizationDecision | Promise<AuthorizationDecision>;

export interface PolicyEvaluatorObject<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> {
  readonly name?: string;
  evaluate: PolicyEvaluatorFn<TRole, TPermission, TMeta>;
}

export type PolicyEvaluator<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
> =
  | PolicyEvaluatorObject<TRole, TPermission, TMeta>
  | PolicyEvaluatorFn<TRole, TPermission, TMeta>;

export interface AuthAuditEvent {
  readonly timestamp: number;
  readonly stage: 'authenticate' | 'authority' | 'authorize';
  readonly decision: 'allow' | 'deny' | 'error' | 'abstain';
  readonly reasonCode: string;
  readonly reason?: string;
  readonly httpStatus: number;
  readonly provider?: string;
  readonly method?: string;
  readonly path?: string;
  readonly requestId?: string;
  readonly principalId?: string;
  readonly tenantId?: string;
  readonly sessionId?: string;
  readonly impersonatorId?: string;
  readonly crossTenant?: boolean;
  readonly minimized?: boolean;
  readonly durationMs?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export type AuthAuditHook = (event: AuthAuditEvent) => void | Promise<void>;

export interface AuthAuditOptions {
  readonly onDecision?: AuthAuditHook;
  readonly mandatoryAudit?: boolean;
  readonly minimizeAuditIdentifiers?: boolean;
  readonly hashIdentifier?: (value: string) => string;
  readonly auditHashSalt?: string;
  readonly clock?: () => number;
}

export interface ReplayClaimInput {
  readonly provider: string;
  readonly deliveryId: string;
  readonly expiresAt: number;
}

export interface ReplayStore {
  consume(key: string, ttlMs: number, now?: number): boolean | Promise<boolean>;
  has?(key: string, now?: number): boolean | Promise<boolean>;
  claim?(input: ReplayClaimInput): boolean | Promise<boolean>;
}
