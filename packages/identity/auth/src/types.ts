import type { Context } from '@nextrush/types';

export interface StateCarrier {
  readonly state: Record<string | symbol, unknown>;
}

export type AuthMethod = 'bearer' | 'cookie' | 'api-key' | 'session' | 'custom' | (string & {});

export type AuthMode = 'required' | 'optional';

export type CrossTenantDenialMode = '403' | '404';

export interface Principal {
  readonly id: string;
  readonly type?: string;
  readonly provider?: string;
  readonly email?: string;
  readonly name?: string;
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
  readonly claims: Readonly<Record<string, unknown>>;
}

export interface TenantScope {
  readonly tenantId: string;
  readonly orgId?: string;
  readonly branchId?: string;
  readonly workspaceId?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ImpersonationContext {
  readonly actorId: string;
  readonly reason: string;
  readonly expiresAt: number;
  readonly allowedActions: readonly string[];
  readonly sessionId?: string;
  readonly ticketId?: string;
}

export interface AuthenticatedAuthContext {
  readonly status: 'authenticated';
  readonly authenticated: true;
  readonly principal: Principal;
  readonly provider: string;
  readonly method?: AuthMethod;
  readonly sessionId?: string;
  readonly scope?: TenantScope;
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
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

export type AuthContext = AuthenticatedAuthContext | UnauthenticatedAuthContext;

export type AuthenticatedAuth = AuthenticatedAuthContext;

export type AuthResolution =
  | { readonly status: 'authenticated'; readonly auth: AuthenticatedAuthContext }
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

export interface AuthProvider {
  readonly name: string;
  authenticate(ctx: Context, signal?: AbortSignal): AuthResolution | Promise<AuthResolution>;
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
}

export type AuthorityResolution =
  | {
      readonly status: 'active';
      readonly scope: TenantScope;
      readonly roles: readonly string[];
      readonly permissions: readonly string[];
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

export interface AuthorityRequest {
  readonly ctx: Context;
  readonly auth: AuthenticatedAuthContext;
  readonly requested?: Partial<TenantScope>;
  readonly signal?: AbortSignal;
}

export type AuthorityResolverFn = (
  request: AuthorityRequest
) => AuthorityResolution | Promise<AuthorityResolution>;

export interface AuthorityResolver {
  readonly name?: string;
  resolve: AuthorityResolverFn;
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

export type PolicyEvaluatorFn = (
  ctx: Context,
  auth: AuthenticatedAuthContext,
  signal: AbortSignal
) => AuthorizationDecision | Promise<AuthorizationDecision>;

export interface PolicyEvaluatorObject {
  readonly name?: string;
  evaluate: PolicyEvaluatorFn;
}

export type PolicyEvaluator = PolicyEvaluatorObject | PolicyEvaluatorFn;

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
