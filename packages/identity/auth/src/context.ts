import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { AUTH_CONTEXT_KEY } from '@nextrush/stage-meta';
import { authRequiredError, authStateMutationError } from './errors.js';
import type {
  AuthContext,
  AuthenticatedAuthContext,
  ImpersonationContext,
  Principal,
  StateCarrier,
  TenantScope,
} from './types.js';

export interface SetAuthOptions {
  readonly replace?: boolean;
}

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
  const out = Object.create(null) as Record<string, unknown>;
  if (!isPlainObjectRecord(input)) {
    return Object.freeze(out);
  }
  const seen = new WeakSet<object>();
  seen.add(input);
  for (const key of Object.keys(input)) {
    if (isForbiddenProtoKey(key) || !Object.hasOwn(input, key)) continue;
    out[key] = sanitizeValue(input[key], seen);
  }
  return Object.freeze(out);
}

export function freezeStringList(values: readonly string[] | undefined): readonly string[] {
  if (!Array.isArray(values) || values.length === 0) {
    return EMPTY_STRINGS;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item === 'string' && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return Object.freeze(out);
}

const EMPTY_STRINGS: readonly string[] = Object.freeze([]);

export function normalizeScope(scope: TenantScope): TenantScope {
  const out: {
    tenantId: string;
    orgId?: string;
    branchId?: string;
    workspaceId?: string;
    metadata?: Readonly<Record<string, unknown>>;
  } = { tenantId: scope.tenantId };
  if (scope.orgId !== undefined) out.orgId = scope.orgId;
  if (scope.branchId !== undefined) out.branchId = scope.branchId;
  if (scope.workspaceId !== undefined) out.workspaceId = scope.workspaceId;
  if (scope.metadata !== undefined) out.metadata = sanitizeClaims(scope.metadata);
  return Object.freeze(out);
}

function normalizeImpersonation(imp: ImpersonationContext): ImpersonationContext {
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
  return Object.freeze(out) as unknown as ImpersonationContext;
}

export function normalizePrincipal(
  principal: Principal,
  overrideRoles?: readonly string[],
  overridePermissions?: readonly string[],
  overrideClaims?: Readonly<Record<string, unknown>>
): Principal {
  const roles = freezeStringList(overrideRoles ?? principal.roles);
  const permissions = freezeStringList(overridePermissions ?? principal.permissions);
  const claims = sanitizeClaims(overrideClaims ?? principal.claims);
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
  return Object.freeze(out);
}

export function normalizeAuthContext(auth: AuthContext): AuthContext {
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
    return Object.freeze(out);
  }

  const rawRoles = auth.roles as readonly string[] | undefined;
  const rawPermissions = auth.permissions as readonly string[] | undefined;
  const roles = freezeStringList(rawRoles ?? auth.principal.roles);
  const permissions = freezeStringList(rawPermissions ?? auth.principal.permissions);
  const principal = normalizePrincipal(auth.principal, roles, permissions);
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

  return Object.freeze(out);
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

export function getAuth(ctx: StateCarrier): AuthContext | undefined {
  const state = ctx.state as unknown;
  if (typeof state !== 'object' || state === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(state, AUTH_CONTEXT_KEY);
  if (descriptor === undefined || !('value' in descriptor)) return undefined;
  return isAuthContextValue(descriptor.value) ? descriptor.value : undefined;
}

export function requireAuth(ctx: StateCarrier): AuthenticatedAuthContext {
  const auth = getAuth(ctx);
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
