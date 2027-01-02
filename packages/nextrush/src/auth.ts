import { NextRushError } from '@nextrush/errors';
import { describeMissingAuthPeerError } from './auth-peer-guard.js';
import { detectInstallCommand } from './peer-guard.js';

type AuthModule = typeof import('@nextrush/auth');

let authPkg: AuthModule;

try {
  authPkg = await import('@nextrush/auth');
} catch (err) {
  const guardedMessage = describeMissingAuthPeerError(err);
  if (guardedMessage === null) throw err;
  throw new NextRushError(guardedMessage, {
    code: 'AUTH_PEER_MISSING',
    status: 500,
    fix: `Run \`${detectInstallCommand()} @nextrush/auth\` and retry.`,
    cause: err,
  });
}

export const AuthError = authPkg.AuthError;
export const abstain = authPkg.abstain;
export const authAuthorityFailedError = authPkg.authAuthorityFailedError;
export const authConfigError = authPkg.authConfigError;
export const authImpersonationExpiredError = authPkg.authImpersonationExpiredError;
export const authImpersonationForbiddenError = authPkg.authImpersonationForbiddenError;
export const authImpersonationInvalidError = authPkg.authImpersonationInvalidError;
export const authImpersonationNestedError = authPkg.authImpersonationNestedError;
export const authInvalidCredentialsError = authPkg.authInvalidCredentialsError;
export const authMaskedNotFoundError = authPkg.authMaskedNotFoundError;
export const authProviderFailedError = authPkg.authProviderFailedError;
export const authRequiredError = authPkg.authRequiredError;
export const authScopeDeniedError = authPkg.authScopeDeniedError;
export const authStateMutationError = authPkg.authStateMutationError;
export const authzAuditFailedError = authPkg.authzAuditFailedError;
export const authzAuditRequiredError = authPkg.authzAuditRequiredError;
export const authzConstraintInvalidError = authPkg.authzConstraintInvalidError;
export const authzDeniedError = authPkg.authzDeniedError;
export const authzEvaluationFailedError = authPkg.authzEvaluationFailedError;
export const authzEvaluatorTimeoutError = authPkg.authzEvaluatorTimeoutError;
export const authenticate = authPkg.authenticate;
export const authorize = authPkg.authorize;
export const buildScopePath = authPkg.buildScopePath;
export const buildScopedFilter = authPkg.buildScopedFilter;
export const composeProviders = authPkg.composeProviders;
export const createAuth = authPkg.createAuth;
export const forbidImpersonation = authPkg.forbidImpersonation;
export const freezeStringList = authPkg.freezeStringList;
export const getAuth = authPkg.getAuth;
export const getScopeId = authPkg.getScopeId;
export const grantedScopes = authPkg.grantedScopes;
export const isAuthError = authPkg.isAuthError;
export const isAuthenticated = authPkg.isAuthenticated;
export const normalizeAuthContext = authPkg.normalizeAuthContext;
export const normalizePrincipal = authPkg.normalizePrincipal;
export const normalizeScope = authPkg.normalizeScope;
export const okAuth = authPkg.okAuth;
export const requireAuth = authPkg.requireAuth;
export const requirePermission = authPkg.requirePermission;
export const requireRole = authPkg.requireRole;
export const requireScope = authPkg.requireScope;
export const resolveAuthority = authPkg.resolveAuthority;
export const sanitizeClaims = authPkg.sanitizeClaims;
export const setAuth = authPkg.setAuth;
export const toTenantScope = authPkg.toTenantScope;
export const unauthenticated = authPkg.unauthenticated;
export const validateImpersonation = authPkg.validateImpersonation;
export const validateScopeConstraints = authPkg.validateScopeConstraints;

export type {
  AuthAuditEvent,
  AuthAuditHook,
  AuthAuditOptions,
  AuthContext,
  AuthDefaults,
  AuthErrorOptions,
  AuthInstance,
  AuthMethod,
  AuthMode,
  AuthOptionalOptions,
  AuthProtectOptions,
  AuthProvider,
  AuthResolution,
  AuthenticatedAuth,
  AuthenticatedAuthContext,
  AuthenticateOptions,
  AuthorityRequest,
  AuthorityResolution,
  AuthorityResolver,
  AuthorityResolverFn,
  AuthorizationDecision,
  AuthorizeOptions,
  ComposeProvidersOptions,
  CreateAuthConfig,
  CrossTenantDenialMode,
  ImpersonationContext,
  OkAuthInput,
  PolicyEvaluator,
  PolicyEvaluatorFn,
  PolicyEvaluatorObject,
  Principal,
  ReplayClaimInput,
  ReplayStore,
  ResolveAuthorityOptions,
  RolePermissionOptions,
  ScopeConstraint,
  ScopeConstraintOp,
  ScopeConstraintValidationOptions,
  ScopeNode,
  ScopedGrant,
  ScopedGrantInput,
  SetAuthOptions,
  StateCarrier,
  TenantScope,
  UnauthenticatedAuthContext,
  UnauthenticatedOptions,
  ValidateImpersonationOptions,
} from '@nextrush/auth';
