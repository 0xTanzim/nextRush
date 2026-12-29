export {
  AuthError,
  authAuthorityFailedError,
  authConfigError,
  authImpersonationExpiredError,
  authImpersonationForbiddenError,
  authImpersonationInvalidError,
  authImpersonationNestedError,
  authInvalidCredentialsError,
  authProviderFailedError,
  authRequiredError,
  authScopeDeniedError,
  authStateMutationError,
  authzAuditFailedError,
  authzAuditRequiredError,
  authzConstraintInvalidError,
  authzDeniedError,
  authzEvaluationFailedError,
  authzEvaluatorTimeoutError,
  type AuthErrorOptions,
} from './errors.js';

export {
  freezeStringList,
  getAuth,
  normalizeAuthContext,
  normalizePrincipal,
  normalizeScope,
  requireAuth,
  sanitizeClaims,
  setAuth,
  type SetAuthOptions,
} from './context.js';

export {
  authenticate,
  composeProviders,
  type AuthenticateOptions,
  type ComposeProvidersOptions,
} from './provider.js';

export {
  resolveAuthority,
  validateImpersonation,
  type ResolveAuthorityOptions,
  type ValidateImpersonationOptions,
} from './authority.js';

export {
  authorize,
  buildScopedFilter,
  validateScopeConstraints,
  type AuthorizeOptions,
} from './authorize.js';

export {
  forbidImpersonation,
  requirePermission,
  requireRole,
  requireScope,
  type RolePermissionOptions,
} from './helpers.js';

export {
  createAuth,
  type AuthDefaults,
  type AuthInstance,
  type AuthOptionalOptions,
  type AuthProtectOptions,
  type CreateAuthConfig,
} from './facade.js';

export type {
  AuthAuditEvent,
  AuthAuditHook,
  AuthAuditOptions,
  AuthContext,
  AuthenticatedAuth,
  AuthenticatedAuthContext,
  AuthMethod,
  AuthMode,
  AuthProvider,
  AuthResolution,
  AuthorityRequest,
  AuthorityResolution,
  AuthorityResolver,
  AuthorityResolverFn,
  AuthorizationDecision,
  CrossTenantDenialMode,
  ImpersonationContext,
  PolicyEvaluator,
  PolicyEvaluatorFn,
  PolicyEvaluatorObject,
  Principal,
  ReplayClaimInput,
  ReplayStore,
  ScopeConstraint,
  ScopeConstraintOp,
  ScopeConstraintValidationOptions,
  StateCarrier,
  TenantScope,
  UnauthenticatedAuthContext,
} from './types.js';
