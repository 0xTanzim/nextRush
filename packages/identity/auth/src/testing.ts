import type { Context } from '@nextrush/types';
import { freezeStringList, normalizeAuthContext, sanitizeClaims } from './context.js';
import { authImpersonationNestedError } from './errors.js';
import type {
  AuthProvider,
  AuthResolution,
  AuthenticatedAuthContext,
  AuthorityRequest,
  AuthorityResolution,
  AuthorityResolver,
  ImpersonationContext,
  Principal,
  ReplayClaimInput,
  ReplayStore,
} from './types.js';

export interface MockAuthProviderOptions {
  readonly name?: string;
}

export function mockAuthProvider(
  resultOrFn:
    | AuthResolution
    | ((ctx: Context, signal?: AbortSignal) => AuthResolution | Promise<AuthResolution>),
  options?: MockAuthProviderOptions
): AuthProvider {
  return {
    name: options?.name ?? 'mock',
    authenticate(ctx, signal) {
      return typeof resultOrFn === 'function' ? resultOrFn(ctx, signal) : resultOrFn;
    },
  };
}

export interface MockAuthorityResolverOptions {
  readonly name?: string;
}

export function mockAuthorityResolver(
  resultOrFn:
    | AuthorityResolution
    | ((request: AuthorityRequest) => AuthorityResolution | Promise<AuthorityResolution>),
  options?: MockAuthorityResolverOptions
): AuthorityResolver {
  return {
    name: options?.name ?? 'mock-authority',
    resolve(request) {
      return typeof resultOrFn === 'function' ? resultOrFn(request) : resultOrFn;
    },
  };
}

export interface TestAuthContextOverrides
  extends Partial<Omit<AuthenticatedAuthContext, 'status' | 'authenticated' | 'principal'>> {
  readonly principal?: Partial<Principal>;
}

export function createTestAuthContext(
  overrides: TestAuthContextOverrides = {}
): AuthenticatedAuthContext {
  const roles = freezeStringList(overrides.roles ?? overrides.principal?.roles);
  const permissions = freezeStringList(overrides.permissions ?? overrides.principal?.permissions);
  const principal: Principal = {
    id: overrides.principal?.id ?? 'test-user',
    ...(overrides.principal?.type !== undefined ? { type: overrides.principal.type } : {}),
    ...(overrides.principal?.provider !== undefined
      ? { provider: overrides.principal.provider }
      : {}),
    ...(overrides.principal?.email !== undefined ? { email: overrides.principal.email } : {}),
    ...(overrides.principal?.name !== undefined ? { name: overrides.principal.name } : {}),
    roles,
    permissions,
    claims: sanitizeClaims(overrides.principal?.claims),
  };

  const auth: AuthenticatedAuthContext = {
    status: 'authenticated',
    authenticated: true,
    principal,
    provider: overrides.provider ?? 'test',
    roles,
    permissions,
    ...(overrides.method !== undefined ? { method: overrides.method } : {}),
    ...(overrides.sessionId !== undefined ? { sessionId: overrides.sessionId } : {}),
    ...(overrides.scope !== undefined ? { scope: overrides.scope } : {}),
    ...(overrides.grants !== undefined ? { grants: overrides.grants } : {}),
    ...(overrides.authoritySource !== undefined
      ? { authoritySource: overrides.authoritySource }
      : {}),
    ...(overrides.authorityVersion !== undefined
      ? { authorityVersion: overrides.authorityVersion }
      : {}),
    ...(overrides.impersonation !== undefined ? { impersonation: overrides.impersonation } : {}),
    ...(overrides.expiresAt !== undefined ? { expiresAt: overrides.expiresAt } : {}),
    ...(overrides.issuedAt !== undefined ? { issuedAt: overrides.issuedAt } : {}),
    ...(overrides.raw !== undefined ? { raw: overrides.raw } : {}),
  };

  return normalizeAuthContext(auth) as AuthenticatedAuthContext;
}

export function asImpersonator(
  auth: AuthenticatedAuthContext,
  impersonation: Partial<ImpersonationContext> = {}
): AuthenticatedAuthContext {
  if (auth.impersonation !== undefined) {
    throw authImpersonationNestedError();
  }
  const imp: ImpersonationContext = {
    actorId: impersonation.actorId ?? 'admin-1',
    reason: impersonation.reason ?? 'support-session',
    expiresAt: impersonation.expiresAt ?? Date.now() + 60_000,
    allowedActions: freezeStringList(impersonation.allowedActions),
    ...(impersonation.sessionId !== undefined ? { sessionId: impersonation.sessionId } : {}),
    ...(impersonation.ticketId !== undefined ? { ticketId: impersonation.ticketId } : {}),
  };
  return normalizeAuthContext({
    ...auth,
    impersonation: imp,
  }) as AuthenticatedAuthContext;
}

export interface MemoryReplayStoreOptions {
  readonly clock?: () => number;
  readonly maxEntries?: number;
}

export function createMemoryReplayStore(
  options?: MemoryReplayStoreOptions
): ReplayStore & { claim(input: ReplayClaimInput): boolean } {
  const clock = options?.clock ?? Date.now;
  const maxEntries = options?.maxEntries ?? 10_000;
  const entries = new Map<string, number>();

  const pruneExpired = (now: number): void => {
    for (const [key, expiresAt] of entries) {
      if (expiresAt <= now) {
        entries.delete(key);
      }
    }
  };

  return {
    consume(key: string, ttlMs: number, now = clock()): boolean {
      const existing = entries.get(key);
      if (existing !== undefined && existing > now) {
        return false;
      }
      if (entries.size >= maxEntries) {
        pruneExpired(now);
        while (entries.size >= maxEntries) {
          const oldest = entries.keys().next();
          if (oldest.done) break;
          entries.delete(oldest.value);
        }
      }
      entries.set(key, now + ttlMs);
      return true;
    },
    has(key: string, now = clock()): boolean {
      const expiresAt = entries.get(key);
      if (expiresAt === undefined) return false;
      if (expiresAt <= now) {
        entries.delete(key);
        return false;
      }
      return true;
    },
    claim(input: ReplayClaimInput): boolean {
      const now = clock();
      const ttlMs = input.expiresAt - now;
      if (ttlMs <= 0) return false;
      const key = `${input.provider}\0${input.deliveryId}`;
      const existing = entries.get(key);
      if (existing !== undefined && existing > now) {
        return false;
      }
      if (entries.size >= maxEntries) {
        pruneExpired(now);
        while (entries.size >= maxEntries) {
          const oldest = entries.keys().next();
          if (oldest.done) break;
          entries.delete(oldest.value);
        }
      }
      entries.set(key, input.expiresAt);
      return true;
    },
  };
}
