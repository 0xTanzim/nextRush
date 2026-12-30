import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { AUTH_CONTEXT_KEY } from '@nextrush/stage-meta';
import { authRequiredError, authScopeDeniedError, authStateMutationError } from './errors.js';
import type {
  AuthContext,
  AuthenticatedAuth,
  AuthenticatedAuthContext,
  ImpersonationContext,
  Principal,
  StateCarrier,
  TenantScope,
} from './types.js';

export interface SetAuthOptions {
  readonly replace?: boolean;
}

const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const NORMALIZED_LISTS = new WeakSet<object>([EMPTY_STRINGS]);
const NORMALIZED_CLAIMS = new WeakSet<object>();
const NORMALIZED_SCOPES = new WeakSet<object>();
const NORMALIZED_IMPERSONATIONS = new WeakSet<object>();
const NORMALIZED_PRINCIPALS = new WeakSet<object>();
const NORMALIZED_AUTH_CONTEXTS = new WeakSet<object>();

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    const proto = Object.getPrototypeOf(value) as object | null;
    return proto === null || proto === Object.prototype;
  } catch {
    return false;
  }
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      out.push(sanitizeValue(item, seen));
    }
    return Object.freeze(out);
  }
  if (isPlainObjectRecord(value)) {
    const out = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value)) {
      if (isForbiddenProtoKey(key) || !Object.hasOwn(value, key)) continue;
      out[key] = sanitizeValue(value[key], seen);
    }
    return Object.freeze(out);
  }
  return value;
}

export function cloneAndFreezeValue<T>(value: T): T {
  return sanitizeValue(value, new WeakSet<object>()) as T;
}

export function sanitizeClaims(input: unknown): Readonly<Record<string, unknown>> {
  if (typeof input === 'object' && input !== null && NORMALIZED_CLAIMS.has(input)) {
    return input as Readonly<Record<string, unknown>>;
  }
  const out = Object.create(null) as Record<string, unknown>;
  if (!isPlainObjectRecord(input)) {
    const frozen = Object.freeze(out);
    NORMALIZED_CLAIMS.add(frozen);
    return frozen;
  }
  const seen = new WeakSet<object>();
  seen.add(input);
  for (const key of Object.keys(input)) {
    if (isForbiddenProtoKey(key) || !Object.hasOwn(input, key)) continue;
    out[key] = sanitizeValue(input[key], seen);
  }
  const frozen = Object.freeze(out);
  NORMALIZED_CLAIMS.add(frozen);
  return frozen;
}

export function freezeStringList(values: readonly string[] | undefined): readonly string[] {
  if (values === undefined || !Array.isArray(values) || values.length === 0) {
    return EMPTY_STRINGS;
  }
  const list: readonly string[] = values;
  if (NORMALIZED_LISTS.has(list)) {
    return list;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item === 'string' && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  const frozen = Object.freeze(out);
  NORMALIZED_LISTS.add(frozen);
  return frozen;
}

export function isValidScopeIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !isForbiddenProtoKey(value)
  );
}

const OPTIONAL_SCOPE_KEYS = ['orgId', 'branchId', 'workspaceId'] as const;

export function normalizeScope(scope: TenantScope): TenantScope {
  if (NORMALIZED_SCOPES.has(scope)) {
    return scope;
  }
  const raw: unknown = scope;
  if (typeof raw !== 'object' || raw === null) {
    throw authScopeDeniedError('Scope must be a non-null object');
  }
  if (!Object.hasOwn(scope, 'tenantId') || !isValidScopeIdentifier(scope.tenantId)) {
    throw authScopeDeniedError('Scope tenantId must be a valid non-empty identifier');
  }
  const out: {
    tenantId: string;
    orgId?: string;
    branchId?: string;
    workspaceId?: string;
    metadata?: Readonly<Record<string, unknown>>;
  } = { tenantId: scope.tenantId };
  for (const key of OPTIONAL_SCOPE_KEYS) {
    if (!Object.hasOwn(scope, key)) continue;
    const val = scope[key];
    if (val === undefined) continue;
    if (!isValidScopeIdentifier(val)) {
      throw authScopeDeniedError(`Scope ${key} must be a valid non-empty identifier`, {
        details: { field: key },
      });
    }
    out[key] = val;
  }
  if (Object.hasOwn(scope, 'metadata') && scope.metadata !== undefined) {
    out.metadata = sanitizeClaims(scope.metadata);
  }
  const frozen = Object.freeze(out);
  NORMALIZED_SCOPES.add(frozen);
  return frozen;
}

function normalizeImpersonation(imp: ImpersonationContext): ImpersonationContext {
  if (NORMALIZED_IMPERSONATIONS.has(imp)) {
    return imp;
  }
  const rawRecord = imp as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {
    actorId: imp.actorId,
    reason: imp.reason,
    expiresAt: imp.expiresAt,
    allowedActions: freezeStringList(imp.allowedActions),
  };
  if (imp.sessionId !== undefined) out.sessionId = imp.sessionId;
  if (imp.ticketId !== undefined) out.ticketId = imp.ticketId;
  // Preserve nested indicator so authority/authorize validation rejects tampered nested objects.
  if (Object.hasOwn(rawRecord, 'impersonation') && rawRecord.impersonation !== undefined) {
    out.impersonation = rawRecord.impersonation;
  }
  const frozen = Object.freeze(out) as unknown as ImpersonationContext;
  NORMALIZED_IMPERSONATIONS.add(frozen);
  return frozen;
}

export function normalizePrincipal(
  principal: Principal,
  overrideRoles?: readonly string[],
  overridePermissions?: readonly string[],
  overrideClaims?: Readonly<Record<string, unknown>>
): Principal {
  if (
    overrideRoles === undefined &&
    overridePermissions === undefined &&
    overrideClaims === undefined &&
    NORMALIZED_PRINCIPALS.has(principal)
  ) {
    return principal;
  }
  const roles = freezeStringList(overrideRoles ?? principal.roles);
  const permissions = freezeStringList(overridePermissions ?? principal.permissions);
  const claims = sanitizeClaims(overrideClaims ?? principal.claims);
  if (
    NORMALIZED_PRINCIPALS.has(principal) &&
    principal.roles === roles &&
    principal.permissions === permissions &&
    principal.claims === claims
  ) {
    return principal;
  }
  const out: {
    id: string;
    type?: string;
    provider?: string;
    email?: string;
    name?: string;
    roles: readonly string[];
    permissions: readonly string[];
    claims: Readonly<Record<string, unknown>>;
  } = {
    id: principal.id,
    roles,
    permissions,
    claims,
  };
  if (principal.type !== undefined) out.type = principal.type;
  if (principal.provider !== undefined) out.provider = principal.provider;
  if (principal.email !== undefined) out.email = principal.email;
  if (principal.name !== undefined) out.name = principal.name;
  const frozen = Object.freeze(out);
  NORMALIZED_PRINCIPALS.add(frozen);
  return frozen;
}

export function normalizeAuthContext(auth: AuthContext): AuthContext {
  if (NORMALIZED_AUTH_CONTEXTS.has(auth)) {
    return auth;
  }
  if (auth.status === 'unauthenticated') {
    const out: {
      status: 'unauthenticated';
      authenticated: false;
      reason?: string;
      provider?: string;
    } = {
      status: 'unauthenticated',
      authenticated: false,
    };
    if (auth.reason !== undefined) out.reason = auth.reason;
    if (auth.provider !== undefined) out.provider = auth.provider;
    const frozen = Object.freeze(out);
    NORMALIZED_AUTH_CONTEXTS.add(frozen);
    return frozen;
  }

  const rawRoles = auth.roles as readonly string[] | undefined;
  const rawPermissions = auth.permissions as readonly string[] | undefined;
  const roles = freezeStringList(rawRoles ?? auth.principal.roles);
  const permissions = freezeStringList(rawPermissions ?? auth.principal.permissions);
  const principal =
    NORMALIZED_PRINCIPALS.has(auth.principal) &&
    auth.principal.roles === roles &&
    auth.principal.permissions === permissions
      ? auth.principal
      : normalizePrincipal(auth.principal, roles, permissions);
  const out: {
    status: 'authenticated';
    authenticated: true;
    principal: Principal;
    provider: string;
    method?: AuthenticatedAuthContext['method'];
    sessionId?: string;
    scope?: TenantScope;
    roles: readonly string[];
    permissions: readonly string[];
    entitlements?: readonly string[];
    authoritySource?: 'token' | 'authority';
    authorityVersion?: string | number;
    impersonation?: ImpersonationContext;
    expiresAt?: number;
    issuedAt?: number;
    raw?: unknown;
  } = {
    status: 'authenticated',
    authenticated: true,
    principal,
    provider: auth.provider,
    roles,
    permissions,
  };

  if (auth.method !== undefined) out.method = auth.method;
  if (auth.sessionId !== undefined) out.sessionId = auth.sessionId;
  if (auth.scope !== undefined) out.scope = normalizeScope(auth.scope);
  if (auth.entitlements !== undefined) out.entitlements = freezeStringList(auth.entitlements);
  if (auth.authoritySource !== undefined) out.authoritySource = auth.authoritySource;
  if (auth.authorityVersion !== undefined) out.authorityVersion = auth.authorityVersion;
  if (Object.hasOwn(auth, 'impersonation') && auth.impersonation !== undefined) {
    out.impersonation =
      (auth.impersonation as unknown) === null
        ? auth.impersonation
        : normalizeImpersonation(auth.impersonation);
  }
  if (auth.expiresAt !== undefined) out.expiresAt = auth.expiresAt;
  if (auth.issuedAt !== undefined) out.issuedAt = auth.issuedAt;
  // Never freeze `raw`: adapters may attach unfrozen Proxy or reactive getter objects.
  if (auth.raw !== undefined) out.raw = auth.raw;

  const frozen = Object.freeze(out);
  NORMALIZED_AUTH_CONTEXTS.add(frozen);
  return frozen;
}

export function isAuthenticated<
  TRole extends string = string,
  TPermission extends string = string,
>(
  auth: AuthContext<TRole, TPermission> | undefined
): auth is AuthenticatedAuth<TRole, TPermission> {
  return auth?.status === 'authenticated';
}

function isAuthContextValue(value: unknown): value is AuthContext {
  if (typeof value !== 'object' || value === null) return false;
  const status = (value as { status?: unknown }).status;
  const authenticated = (value as { authenticated?: unknown }).authenticated;
  return (
    (status === 'authenticated' && authenticated === true) ||
    (status === 'unauthenticated' && authenticated === false)
  );
}

export function getAuth<
  TRole extends string = string,
  TPermission extends string = string,
>(ctx: StateCarrier): AuthContext<TRole, TPermission> | undefined {
  const state = ctx.state as unknown;
  if (typeof state !== 'object' || state === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(state, AUTH_CONTEXT_KEY);
  if (descriptor === undefined || !('value' in descriptor)) return undefined;
  return isAuthContextValue(descriptor.value)
    ? (descriptor.value as AuthContext<TRole, TPermission>)
    : undefined;
}

export function requireAuth<
  TRole extends string = string,
  TPermission extends string = string,
>(ctx: StateCarrier): AuthenticatedAuthContext<TRole, TPermission> {
  const auth = getAuth<TRole, TPermission>(ctx);
  if (auth?.status !== 'authenticated') {
    throw authRequiredError('Authenticated context is required');
  }
  return auth;
}

export function setAuth<T extends AuthContext>(
  ctx: StateCarrier,
  auth: T,
  options?: SetAuthOptions
): T {
  const state = ctx.state as unknown;
  if (typeof state !== 'object' || state === null) {
    throw authStateMutationError('Cannot attach auth context to a non-object state container');
  }
  const existing = Object.getOwnPropertyDescriptor(state, AUTH_CONTEXT_KEY);
  if (existing !== undefined) {
    if (options?.replace !== true) {
      throw authStateMutationError();
    }
    if (existing.configurable === false) {
      throw authStateMutationError('Cannot replace non-configurable AUTH_CONTEXT_KEY slot');
    }
  }
  const normalized = normalizeAuthContext(auth) as T;
  try {
    Object.defineProperty(state, AUTH_CONTEXT_KEY, {
      value: normalized,
      enumerable: false,
      writable: false,
      configurable: true,
    });
  } catch (cause) {
    throw authStateMutationError('Cannot attach auth context to immutable state object', { cause });
  }
  return normalized;
}
