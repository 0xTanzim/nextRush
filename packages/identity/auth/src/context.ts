import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import {
  ALLOW_CROSS_TENANT_AMBIENT_KEY,
  AUTH_CONTEXT_KEY,
  AUTH_REBIND_HOOK_KEY,
  bindingCoversPath,
  checkTenantAuthScopeBinding,
  readAmbientTenantBinding,
  TENANT_CONTEXT_KEY,
  type AmbientTenantBinding,
  type ScopeBindingMismatch,
} from '@nextrush/stage-meta';
import type { ScopedGrant, ScopedGrantInput, ScopeNode } from '@nextrush/types';
import {
  authConfigError,
  authRequiredError,
  authScopeDeniedError,
  authStateMutationError,
  authzConstraintInvalidError,
  isPassThroughAuthError,
} from './errors.js';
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
  readonly allowCrossTenantAmbient?: boolean;
}

const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const NORMALIZED_LISTS = new WeakSet<object>([EMPTY_STRINGS]);
const NORMALIZED_CLAIMS = new WeakSet<object>();
const NORMALIZED_SCOPES = new WeakSet<object>();
const NORMALIZED_GRANTS = new WeakSet<object>();
const NORMALIZED_IMPERSONATIONS = new WeakSet<object>();
const NORMALIZED_PRINCIPALS = new WeakSet<object>();
const NORMALIZED_AUTH_CONTEXTS = new WeakSet<object>();
const MAX_GRANTS = 256;

function isPlainObjectRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  try {
    const proto = Object.getPrototypeOf(value) as object | null;
    return proto === null || proto === Object.prototype;
  } catch {
    return false;
  }
}

const MAX_SANITIZE_DEPTH = 32;

interface SanitizeWalk {
  readonly activeStack: WeakSet<object>;
  readonly memo: WeakMap<object, unknown>;
  readonly onOverflow: 'drop' | 'reject';
}

function createWalk(onOverflow: SanitizeWalk['onOverflow']): SanitizeWalk {
  return { activeStack: new WeakSet<object>(), memo: new WeakMap<object, unknown>(), onOverflow };
}

function sanitizeEntries(
  source: Record<string, unknown>,
  out: Record<string, unknown>,
  walk: SanitizeWalk,
  depth: number
): void {
  for (const key of Object.keys(source)) {
    if (isForbiddenProtoKey(key) || !Object.hasOwn(source, key)) continue;
    out[key] = sanitizeValue(source[key], walk, depth);
  }
}

function sanitizeChildren(value: object, walk: SanitizeWalk, depth: number): unknown {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    const out: unknown[] = [];
    for (const item of items) out.push(sanitizeValue(item, walk, depth + 1));
    return Object.freeze(out);
  }
  if (isPlainObjectRecord(value)) {
    const out = Object.create(null) as Record<string, unknown>;
    sanitizeEntries(value, out, walk, depth + 1);
    return Object.freeze(out);
  }
  return value;
}

// Every finished subtree is memoized, including ones cut by a cycle, so shared graphs stay linear.
function sanitizeValue(value: unknown, walk: SanitizeWalk, depth: number): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (walk.activeStack.has(value)) return undefined;
  if (depth > MAX_SANITIZE_DEPTH) {
    if (walk.onOverflow === 'reject') {
      throw authzConstraintInvalidError('Constraint value exceeds the maximum nesting depth');
    }
    return undefined;
  }
  if (walk.memo.has(value)) return walk.memo.get(value);
  walk.activeStack.add(value);
  try {
    const clean = sanitizeChildren(value, walk, depth);
    walk.memo.set(value, clean);
    return clean;
  } finally {
    walk.activeStack.delete(value);
  }
}

export function cloneAndFreezeValue<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  return sanitizeValue(value, createWalk('reject'), 1) as T;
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
  const walk = createWalk('drop');
  walk.activeStack.add(input);
  sanitizeEntries(input, out, walk, 1);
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

const KNOWN_SCOPE_KEYS: ReadonlySet<string> = new Set<string>([
  'tenantId',
  'path',
  'metadata',
]);
const EMPTY_SCOPE_PATH: readonly ScopeNode[] = Object.freeze([]);
export const UNSUPPORTED_SCOPE_FIELD = 'Scope contains unsupported field';

export function hasUnsupportedScopeField(scope: object): boolean {
  if (NORMALIZED_SCOPES.has(scope)) return false;
  for (const key of Object.getOwnPropertyNames(scope)) {
    if (!KNOWN_SCOPE_KEYS.has(key)) return true;
  }
  // Dropping an inherited restriction would silently widen the scope.
  for (const key of KNOWN_SCOPE_KEYS) {
    if (!Object.hasOwn(scope, key) && key in scope) return true;
  }
  return false;
}

function isBindablePath(path: readonly unknown[]): boolean {
  return bindingCoversPath(
    { tenantId: 'probe', path: path as readonly ScopeNode[] },
    'probe',
    path as readonly ScopeNode[]
  );
}

export function normalizeScopePath(path: unknown): readonly ScopeNode[] {
  if (!Array.isArray(path)) {
    throw authScopeDeniedError('Scope path must be an array of { kind, id } nodes', {
      details: { field: 'path' },
    });
  }
  const nodes: readonly unknown[] = path;
  if (nodes.length === 0) return EMPTY_SCOPE_PATH;
  const out: ScopeNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const record =
      typeof node === 'object' && node !== null
        ? (node as { readonly kind?: unknown; readonly id?: unknown })
        : undefined;
    const kind = record !== undefined && Object.hasOwn(record, 'kind') ? record.kind : undefined;
    const id = record !== undefined && Object.hasOwn(record, 'id') ? record.id : undefined;
    if (typeof kind !== 'string' || typeof id !== 'string' || !isBindablePath([{ kind, id }])) {
      throw authScopeDeniedError(
        `Scope path node at index ${String(i)} must have valid non-empty kind and id identifiers`,
        { details: { field: 'path' } }
      );
    }
    out.push(Object.freeze({ kind, id }));
    if (!isBindablePath(out)) {
      throw authScopeDeniedError('Scope path exceeds the maximum depth', {
        details: { field: 'path' },
      });
    }
  }
  return Object.freeze(out);
}

export function grantCoversScopePath(grant: TenantScope, target: readonly ScopeNode[]): boolean {
  const granted = grant.path === undefined ? EMPTY_SCOPE_PATH : normalizeScopePath(grant.path);
  return bindingCoversPath({ tenantId: grant.tenantId, path: granted }, grant.tenantId, target);
}

export function normalizeGrants<
  TRole extends string = string,
  TPermission extends string = string,
>(grants: readonly ScopedGrantInput<TRole, TPermission>[]): readonly ScopedGrant<TRole, TPermission>[] {
  if (NORMALIZED_GRANTS.has(grants)) {
    return grants as readonly ScopedGrant<TRole, TPermission>[];
  }
  const raw: unknown = grants;
  if (!Array.isArray(raw)) {
    throw authConfigError('grants must be an array of ScopedGrant objects');
  }
  if (raw.length > MAX_GRANTS) {
    throw authConfigError(`grants exceeds maximum count (${String(MAX_GRANTS)})`);
  }
  const out: ScopedGrant<TRole, TPermission>[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i] as unknown;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw authConfigError(`grants[${String(i)}] must be a non-null object`);
    }
    const rec = entry as Record<string, unknown>;
    if (!Object.hasOwn(rec, 'tenantId') || !isValidScopeIdentifier(rec.tenantId)) {
      throw authConfigError(`grants[${String(i)}].tenantId must be a valid non-empty identifier`);
    }
    if (!Object.hasOwn(rec, 'path') || !Array.isArray(rec.path)) {
      throw authConfigError(`grants[${String(i)}].path must be an explicit ScopeNode array`);
    }
    if (Object.hasOwn(rec, 'inherit') && rec.inherit !== undefined && typeof rec.inherit !== 'boolean') {
      throw authConfigError(`grants[${String(i)}].inherit must be a boolean when provided`);
    }
    if (!Object.hasOwn(rec, 'inherit') && 'inherit' in rec) {
      throw authConfigError(`grants[${String(i)}].inherit must be an own property`);
    }
    const path = normalizeScopePath(rec.path);
    const roles = freezeStringList(rec.roles as readonly string[] | undefined) as readonly TRole[];
    const permissions = freezeStringList(
      rec.permissions as readonly string[] | undefined
    ) as readonly TPermission[];
    const normalized: {
      tenantId: string;
      path: readonly ScopeNode[];
      roles: readonly TRole[];
      permissions: readonly TPermission[];
      inherit?: boolean;
    } = {
      tenantId: rec.tenantId,
      path,
      roles,
      permissions,
    };
    if (Object.hasOwn(rec, 'inherit') && typeof rec.inherit === 'boolean') {
      normalized.inherit = rec.inherit;
    }
    out.push(Object.freeze(normalized));
  }
  const frozen = Object.freeze(out);
  NORMALIZED_GRANTS.add(frozen);
  return frozen;
}

export function projectGrants<
  TRole extends string = string,
  TPermission extends string = string,
>(
  grants: readonly ScopedGrant<TRole, TPermission>[],
  ambient: AmbientTenantBinding | undefined
): { readonly roles: readonly TRole[]; readonly permissions: readonly TPermission[] } {
  if (ambient === undefined || grants.length === 0) {
    return {
      roles: EMPTY_STRINGS as readonly TRole[],
      permissions: EMPTY_STRINGS as readonly TPermission[],
    };
  }
  const roleSet = new Set<string>();
  const permSet = new Set<string>();
  for (const grant of grants) {
    if (!bindingCoversPath(grant, ambient.tenantId, ambient.path)) continue;
    for (const role of grant.roles) roleSet.add(role);
    for (const perm of grant.permissions) permSet.add(perm);
  }
  return {
    roles: roleSet.size === 0 ? (EMPTY_STRINGS as readonly TRole[]) : (Object.freeze([...roleSet]) as readonly TRole[]),
    permissions:
      permSet.size === 0
        ? (EMPTY_STRINGS as readonly TPermission[])
        : (Object.freeze([...permSet]) as readonly TPermission[]),
  };
}

export function assertNoRolesAndGrantsMix(
  roles: readonly string[] | undefined,
  permissions: readonly string[] | undefined,
  grants: readonly ScopedGrant[] | undefined
): void {
  if (grants === undefined) return;
  const hasRoles = Array.isArray(roles) && roles.length > 0;
  const hasPermissions = Array.isArray(permissions) && permissions.length > 0;
  if (hasRoles || hasPermissions) {
    throw authConfigError('Cannot combine top-level roles or permissions with grants');
  }
}

export function readEnforcedAmbientTenant(
  state: Record<string | symbol, unknown>
): AmbientTenantBinding | undefined {
  const container: unknown = state;
  if (typeof container !== 'object' || container === null) return undefined;
  if (!Object.hasOwn(state, TENANT_CONTEXT_KEY) || state[TENANT_CONTEXT_KEY] === undefined) {
    return undefined;
  }
  // An unreadable tenant must not silently disable cross-tenant enforcement.
  const ambient = readAmbientTenantBinding(state);
  if (ambient === undefined) throw authScopeDeniedError('Ambient tenant context is invalid');
  return ambient;
}

export function ambientMismatchError(
  mismatch: ScopeBindingMismatch
): ReturnType<typeof authScopeDeniedError> {
  if (mismatch.reason === 'tenant_mismatch') {
    return authScopeDeniedError('Authenticated tenant scope does not match the request tenant', {
      details: { field: 'tenantId' },
    });
  }
  if (mismatch.reason === 'path_mismatch') {
    return authScopeDeniedError('Authenticated scope path does not match the request tenant path', {
      details: { field: 'path' },
    });
  }
  return authScopeDeniedError('Authenticated tenant scope is invalid');
}

export function findAmbientTenantFailure(
  ctx: StateCarrier,
  auth: AuthContext
): ReturnType<typeof authScopeDeniedError> | undefined {
  if (auth.status !== 'authenticated') return undefined;
  try {
    const ambient = readEnforcedAmbientTenant(ctx.state);
    if (ambient === undefined) return undefined;
    if (auth.grants !== undefined) {
      const hasMatchingGrant = auth.grants.some((grant) =>
        bindingCoversPath(grant, ambient.tenantId, ambient.path)
      );
      if (!hasMatchingGrant) {
        return authScopeDeniedError(
          'Authenticated grants do not cover the active ambient tenant path',
          { details: { field: 'path' } }
        );
      }
      if (auth.scope === undefined) return undefined;
    }
    if (auth.scope === undefined) {
      return authScopeDeniedError(
        'Unscoped authentication is not permitted when an ambient tenant is active'
      );
    }
    const mismatch = checkTenantAuthScopeBinding(ambient, auth.scope);
    return mismatch === null ? undefined : ambientMismatchError(mismatch);
  } catch (cause) {
    return isPassThroughAuthError(cause) ? cause : authScopeDeniedError(undefined, { cause });
  }
}

export function normalizeScope<
  TMeta extends object = Record<string, unknown>,
>(scope: TenantScope<TMeta>): TenantScope<TMeta> {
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
  if (hasUnsupportedScopeField(scope)) {
    throw authScopeDeniedError(UNSUPPORTED_SCOPE_FIELD);
  }
  const out: {
    tenantId: string;
    path?: readonly ScopeNode[];
    metadata?: Readonly<TMeta>;
  } = { tenantId: scope.tenantId };
  if (Object.hasOwn(scope, 'path') && scope.path !== undefined) {
    out.path = normalizeScopePath(scope.path);
  }
  if (Object.hasOwn(scope, 'metadata') && scope.metadata !== undefined) {
    out.metadata = sanitizeClaims(scope.metadata) as Readonly<TMeta>;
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

  const rawGrants = Object.hasOwn(auth, 'grants') ? auth.grants : undefined;
  const grants = rawGrants !== undefined ? normalizeGrants(rawGrants) : undefined;
  const rawRoles = auth.roles as readonly string[] | undefined;
  const rawPermissions = auth.permissions as readonly string[] | undefined;
  if (grants !== undefined && rawGrants !== undefined && !NORMALIZED_GRANTS.has(rawGrants)) {
    assertNoRolesAndGrantsMix(rawRoles, rawPermissions, grants);
  }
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
    grants?: readonly ScopedGrant[];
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
  if (grants !== undefined) out.grants = grants;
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
  TMeta extends object = Record<string, unknown>,
>(
  auth: AuthContext<TRole, TPermission, TMeta> | undefined
): auth is AuthenticatedAuth<TRole, TPermission, TMeta> {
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
  TMeta extends object = Record<string, unknown>,
>(ctx: StateCarrier): AuthContext<TRole, TPermission, TMeta> | undefined {
  const state = ctx.state as unknown;
  if (typeof state !== 'object' || state === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(state, AUTH_CONTEXT_KEY);
  if (descriptor === undefined || !('value' in descriptor)) return undefined;
  return isAuthContextValue(descriptor.value)
    ? (descriptor.value as AuthContext<TRole, TPermission, TMeta>)
    : undefined;
}

export function requireAuth<
  TRole extends string = string,
  TPermission extends string = string,
  TMeta extends object = Record<string, unknown>,
>(ctx: StateCarrier): AuthenticatedAuthContext<TRole, TPermission, TMeta> {
  const auth = getAuth<TRole, TPermission, TMeta>(ctx);
  if (auth?.status !== 'authenticated') {
    throw authRequiredError('Authenticated context is required');
  }
  return auth;
}

const CROSS_TENANT_OPT_OUT = Symbol('nextrush.auth.crossTenantOptOut');

// The opt-out is bound to one auth context so a later replacement is enforced again.
export function hasCrossTenantOptOut(ctx: StateCarrier, auth: AuthContext): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(ctx.state, CROSS_TENANT_OPT_OUT);
  return descriptor?.value === auth;
}

export function recordCrossTenantOptOut(ctx: StateCarrier, auth: AuthContext | undefined): void {
  try {
    Object.defineProperty(ctx.state, CROSS_TENANT_OPT_OUT, {
      value: auth,
      enumerable: false,
      writable: false,
      configurable: true,
    });
    Object.defineProperty(ctx.state, ALLOW_CROSS_TENANT_AMBIENT_KEY, {
      value: auth !== undefined ? true : undefined,
      enumerable: false,
      writable: false,
      configurable: true,
    });
  } catch (cause) {
    throw authStateMutationError('Cannot attach auth context to immutable state object', { cause });
  }
}

export function rebindAuthForAmbientTenant(
  auth: AuthenticatedAuthContext,
  ambient: AmbientTenantBinding | undefined
): AuthenticatedAuthContext {
  if (auth.grants === undefined) return auth;
  const projected = projectGrants(auth.grants, ambient);
  if (
    auth.roles.length === projected.roles.length &&
    auth.permissions.length === projected.permissions.length &&
    auth.roles.every((r, i) => r === projected.roles[i]) &&
    auth.permissions.every((p, i) => p === projected.permissions[i])
  ) {
    return auth;
  }
  const principal = normalizePrincipal(auth.principal, projected.roles, projected.permissions);
  const next: Record<string, unknown> = {
    ...auth,
    principal,
    roles: projected.roles,
    permissions: projected.permissions,
  };
  const frozen = Object.freeze(next) as unknown as AuthenticatedAuthContext;
  NORMALIZED_AUTH_CONTEXTS.add(frozen);
  return frozen;
}

function installAuthRebindHook(ctx: StateCarrier, auth: AuthenticatedAuthContext): void {
  const hook =
    auth.grants !== undefined
      ? (nextTenant: unknown): void => {
          const binding =
            typeof nextTenant === 'object' && nextTenant !== null
              ? readAmbientTenantBinding({ [TENANT_CONTEXT_KEY]: nextTenant })
              : undefined;
          const current = getAuth(ctx);
          if (current?.status !== 'authenticated' || current.grants === undefined) {
            throw authStateMutationError('Cannot rebind auth context without active grants');
          }
          const rebound = rebindAuthForAmbientTenant(current, binding);
          Object.defineProperty(ctx.state, AUTH_CONTEXT_KEY, {
            value: rebound,
            enumerable: false,
            writable: false,
            configurable: true,
          });
          installAuthRebindHook(ctx, rebound);
        }
      : undefined;
  Object.defineProperty(ctx.state, AUTH_REBIND_HOOK_KEY, {
    value: hook,
    enumerable: false,
    writable: false,
    configurable: true,
  });
}

export function prepareAuth<T extends AuthContext>(ctx: StateCarrier, auth: T, replace: boolean): T {
  const state = ctx.state as unknown;
  if (typeof state !== 'object' || state === null) {
    throw authStateMutationError('Cannot attach auth context to a non-object state container');
  }
  const existing = Object.getOwnPropertyDescriptor(state, AUTH_CONTEXT_KEY);
  if (existing !== undefined) {
    if (!replace) {
      throw authStateMutationError();
    }
    if (existing.configurable === false) {
      throw authStateMutationError('Cannot replace non-configurable AUTH_CONTEXT_KEY slot');
    }
  }
  const normalized = normalizeAuthContext(auth);
  if (normalized.status === 'authenticated' && normalized.grants !== undefined) {
    const ambient = readAmbientTenantBinding(ctx.state);
    return rebindAuthForAmbientTenant(normalized, ambient) as T;
  }
  return normalized as T;
}

export function storeAuth<T extends AuthContext>(
  ctx: StateCarrier,
  normalized: T,
  binding: 'enforce' | 'verified' | 'allow-cross-tenant'
): T {
  const state = ctx.state;
  const effective =
    normalized.status === 'authenticated' && normalized.grants !== undefined
      ? (rebindAuthForAmbientTenant(normalized, readAmbientTenantBinding(state)) as T)
      : normalized;
  if (binding === 'enforce') {
    const failure = findAmbientTenantFailure(ctx, effective);
    if (failure !== undefined) throw failure;
  }
  try {
    Object.defineProperty(state, AUTH_CONTEXT_KEY, {
      value: effective,
      enumerable: false,
      writable: false,
      configurable: true,
    });
    if (effective.status === 'authenticated') {
      installAuthRebindHook(ctx, effective);
    } else if (Object.hasOwn(state, AUTH_REBIND_HOOK_KEY)) {
      Object.defineProperty(state, AUTH_REBIND_HOOK_KEY, {
        value: undefined,
        enumerable: false,
        writable: false,
        configurable: true,
      });
    }
  } catch (cause) {
    throw authStateMutationError('Cannot attach auth context to immutable state object', { cause });
  }
  if (binding === 'allow-cross-tenant' && effective.status === 'authenticated') {
    recordCrossTenantOptOut(ctx, effective);
  } else if (Object.hasOwn(state, CROSS_TENANT_OPT_OUT)) {
    recordCrossTenantOptOut(ctx, undefined);
  }
  return effective;
}

export function setAuth<T extends AuthContext>(
  ctx: StateCarrier,
  auth: T,
  options?: SetAuthOptions
): T {
  return storeAuth(
    ctx,
    prepareAuth(ctx, auth, options?.replace === true),
    options?.allowCrossTenantAmbient === true ? 'allow-cross-tenant' : 'enforce'
  );
}
