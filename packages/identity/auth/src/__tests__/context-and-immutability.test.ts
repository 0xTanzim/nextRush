import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { AUTH_CONTEXT_KEY } from '@nextrush/stage-meta';
import {
  getAuth,
  normalizeAuthContext,
  requireAuth,
  sanitizeClaims,
  setAuth,
  type AuthContext,
  type AuthenticatedAuth,
  type AuthenticatedAuthContext,
  type UnauthenticatedAuthContext,
} from '../index.js';
import { createTestAuthContext } from '../testing.js';
import { createMockContext } from './_helpers.js';

describe('auth context storage, narrowing, and immutability', () => {
  it('supports discriminated-union AuthContext and AuthenticatedAuth alias', () => {
    const auth: AuthenticatedAuth = createTestAuthContext({
      principal: { id: 'user-42', roles: ['editor'], permissions: ['docs:write'], claims: {} },
    });
    const ctx = createMockContext();
    setAuth(ctx, auth);

    const read: AuthContext | undefined = getAuth(ctx);
    expect(read?.status).toBe('authenticated');
    expect(read?.authenticated).toBe(true);
    if (read?.status === 'authenticated') {
      const narrowed: AuthenticatedAuthContext = read;
      expect(narrowed.principal.id).toBe('user-42');
    }

    const anonCtx = createMockContext();
    const unauth: UnauthenticatedAuthContext = {
      status: 'unauthenticated',
      authenticated: false,
      reason: 'anonymous',
    };
    setAuth(anonCtx, unauth);
    const readAnon = getAuth(anonCtx);
    expect(readAnon?.status).toBe('unauthenticated');
    expect(readAnon?.authenticated).toBe(false);
  });

  it('distinguishes getAuth (undefined on absent) from requireAuth (throws 401 AUTH_REQUIRED)', () => {
    const emptyCtx = createMockContext();
    expect(getAuth(emptyCtx)).toBeUndefined();
    expect(() => requireAuth(emptyCtx)).toThrow(
      expect.objectContaining({ status: 401, code: 'AUTH_REQUIRED' })
    );

    const unauthCtx = createMockContext();
    setAuth(unauthCtx, { status: 'unauthenticated', authenticated: false });
    expect(getAuth(unauthCtx)?.status).toBe('unauthenticated');
    expect(() => requireAuth(unauthCtx)).toThrow(
      expect.objectContaining({ status: 401, code: 'AUTH_REQUIRED' })
    );
  });

  it('stores auth context as non-enumerable, non-writable AUTH_CONTEXT_KEY and hides it from serialization', () => {
    const ctx = createMockContext();
    const auth = createTestAuthContext({
      principal: { id: 'u-1', roles: ['reader'], permissions: [], claims: { plan: 'pro' } },
    });

    setAuth(ctx, auth);

    const descriptor = Object.getOwnPropertyDescriptor(ctx.state, AUTH_CONTEXT_KEY);
    expect(descriptor).toBeDefined();
    expect(descriptor?.enumerable).toBe(false);
    expect(descriptor?.writable).toBe(false);

    expect(Object.keys(ctx.state)).toEqual([]);
    expect(Object.getOwnPropertyNames(ctx.state)).toEqual([]);
    expect(JSON.stringify(ctx.state)).toBe('{}');
    expect({ ...ctx.state }).toEqual({});

    expect(() => {
      ctx.state[AUTH_CONTEXT_KEY] = { status: 'unauthenticated', authenticated: false };
    }).toThrow(TypeError);
  });

  it('works with minimal LazyGuardContext-like wrappers exposing only state', () => {
    const backing = createMockContext();
    const auth = createTestAuthContext({
      principal: { id: 'guard-user', roles: ['admin'], permissions: ['*'], claims: {} },
    });
    setAuth(backing, auth);

    const lazyGuardView = {
      get state(): Record<string | symbol, unknown> {
        return backing.state;
      },
    };

    expect(getAuth(lazyGuardView)?.status).toBe('authenticated');
    expect(requireAuth(lazyGuardView).principal.id).toBe('guard-user');
  });

  it('rejects silent overwrite without { replace: true } with 500 AUTH_STATE_MUTATION_ERROR', () => {
    const ctx = createMockContext();
    const first = createTestAuthContext({ principal: { id: 'u-1', roles: [], permissions: [], claims: {} } });
    const second = createTestAuthContext({ principal: { id: 'u-2', roles: [], permissions: [], claims: {} } });

    setAuth(ctx, first);
    expect(() => setAuth(ctx, second)).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTH_STATE_MUTATION_ERROR' })
    );
    expect(requireAuth(ctx).principal.id).toBe('u-1');

    setAuth(ctx, second, { replace: true });
    expect(requireAuth(ctx).principal.id).toBe('u-2');
  });

  it('throws 500 AUTH_STATE_MUTATION_ERROR when ctx.state is frozen or slot is non-configurable', () => {
    const frozenCtx = createMockContext({ state: Object.freeze({}) });
    const auth = createTestAuthContext();
    expect(() => setAuth(frozenCtx, auth)).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTH_STATE_MUTATION_ERROR' })
    );

    const lockedCtx = createMockContext();
    Object.defineProperty(lockedCtx.state, AUTH_CONTEXT_KEY, {
      value: auth,
      enumerable: false,
      writable: false,
      configurable: false,
    });
    expect(() => setAuth(lockedCtx, auth, { replace: true })).toThrow(
      expect.objectContaining({ status: 500, code: 'AUTH_STATE_MUTATION_ERROR' })
    );
  });

  it('ignores prototype-inherited AUTH_CONTEXT_KEY when reading auth context', () => {
    const proto = {
      [AUTH_CONTEXT_KEY]: createTestAuthContext({
        principal: { id: 'spoofed', roles: ['superadmin'], permissions: [], claims: {} },
      }),
    };
    const forgedState = Object.create(proto) as Record<string | symbol, unknown>;
    const ctx = createMockContext({ state: forgedState });

    expect(getAuth(ctx)).toBeUndefined();
    expect(() => requireAuth(ctx)).toThrow(
      expect.objectContaining({ status: 401, code: 'AUTH_REQUIRED' })
    );
  });

  it('preserves unfrozen Proxy and reactive getters on auth.raw while freezing wrapper metadata', () => {
    let getterReads = 0;
    const rawTarget = {
      token: 'opaque',
      get dynamicValue(): number {
        getterReads += 1;
        return getterReads;
      },
    };
    const rawProxy = new Proxy(rawTarget, {
      get(target, prop, receiver): unknown {
        return Reflect.get(target, prop, receiver);
      },
    });

    const ctx = createMockContext();
    const auth = createTestAuthContext({
      raw: rawProxy,
      principal: { id: 'u-proxy', roles: ['member'], permissions: ['read'], claims: { a: 1 } },
    });
    setAuth(ctx, auth);

    const stored = requireAuth(ctx);
    expect(Object.isFrozen(stored)).toBe(true);
    expect(Object.isFrozen(stored.principal)).toBe(true);
    expect(Object.isFrozen(stored.principal.claims)).toBe(true);
    expect(Object.isFrozen(stored.roles)).toBe(true);
    expect(Object.isFrozen(stored.raw)).toBe(false);

    const rawRef = stored.raw as typeof rawTarget;
    expect(rawRef.dynamicValue).toBe(1);
    expect(rawRef.dynamicValue).toBe(2);
    rawRef.token = 'mutated-by-adapter';
    expect(rawRef.token).toBe('mutated-by-adapter');
  });

  it('sanitizes __proto__, constructor, and prototype keys recursively using null-prototype objects', () => {
    const poisonedJson = JSON.parse(
      '{"sub":"u-1","__proto__":{"polluted":true},"constructor":{"prototype":{"admin":true}},"prototype":{"role":"root"},"nested":{"__proto__":{"evil":1},"safe":"ok"}}'
    ) as Record<string, unknown>;

    const clean = sanitizeClaims(poisonedJson);
    expect(Object.getPrototypeOf(clean)).toBeNull();
    expect(Object.hasOwn(clean, '__proto__')).toBe(false);
    expect(Object.hasOwn(clean, 'constructor')).toBe(false);
    expect(Object.hasOwn(clean, 'prototype')).toBe(false);
    expect(clean.sub).toBe('u-1');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).admin).toBeUndefined();

    const nested = clean.nested as Record<string, unknown>;
    expect(Object.getPrototypeOf(nested)).toBeNull();
    expect(Object.hasOwn(nested, '__proto__')).toBe(false);
    expect(nested.safe).toBe('ok');
  });

  it('property: sanitized claims never expose forbidden prototype keys or inherit Object.prototype', async () => {
    const dangerousKeyArb = fc.oneof(
      fc.constant('__proto__'),
      fc.constant('constructor'),
      fc.constant('prototype'),
      fc.string({ minLength: 1, maxLength: 12 })
    );
    const valueArb: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
      node: fc.oneof(
        { depthSize: 'small' },
        fc.string(),
        fc.integer(),
        fc.boolean(),
        fc.constant(null),
        fc.dictionary(dangerousKeyArb, tie('node'), { maxKeys: 5 }),
        fc.array(tie('node'), { maxLength: 4 })
      ),
    })).node;

    await fc.assert(
      fc.property(fc.dictionary(dangerousKeyArb, valueArb, { maxKeys: 8 }), (input) => {
        const sanitized = sanitizeClaims(input);
        const check = (obj: unknown): void => {
          if (typeof obj !== 'object' || obj === null) return;
          if (Array.isArray(obj)) {
            expect(Object.isFrozen(obj)).toBe(true);
            for (const item of obj) check(item);
            return;
          }
          expect(Object.getPrototypeOf(obj)).toBeNull();
          expect(Object.isFrozen(obj)).toBe(true);
          for (const key of Object.keys(obj)) {
            expect(key).not.toBe('__proto__');
            expect(key).not.toBe('constructor');
            expect(key).not.toBe('prototype');
            check((obj as Record<string, unknown>)[key]);
          }
        };
        check(sanitized);
      }),
      { seed: 20260401, numRuns: 100 }
    );
  });

  it('does not mutate caller-supplied roles/permissions/claims arrays or objects', () => {
    const roles = ['user'];
    const permissions = ['read'];
    const claims: Record<string, unknown> = { team: 'core' };
    const ctx = createMockContext();

    setAuth(
      ctx,
      createTestAuthContext({
        roles,
        permissions,
        principal: { id: 'u-copy', roles, permissions, claims },
      })
    );

    roles.push('superadmin');
    permissions.push('delete:*');
    claims.team = 'hacked';

    const stored = requireAuth(ctx);
    expect(stored.roles).toEqual(['user']);
    expect(stored.permissions).toEqual(['read']);
    expect(stored.principal.roles).toEqual(['user']);
    expect(stored.principal.claims.team).toBe('core');
  });

  it('does not resurrect principal roles or permissions when auth.roles or auth.permissions is explicitly empty []', () => {
    const ctx = createMockContext();
    const raw: AuthenticatedAuthContext = {
      status: 'authenticated',
      authenticated: true,
      provider: 'jwt',
      roles: [],
      permissions: [],
      principal: {
        id: 'u-cleared',
        roles: ['owner', 'admin'],
        permissions: ['billing:delete'],
        claims: {},
      },
    };
    const normalized = normalizeAuthContext(raw) as AuthenticatedAuthContext;
    expect(normalized.roles).toEqual([]);
    expect(normalized.permissions).toEqual([]);
    expect(normalized.principal.roles).toEqual([]);
    expect(normalized.principal.permissions).toEqual([]);

    setAuth(ctx, raw);
    const stored = requireAuth(ctx);
    expect(stored.roles).toEqual([]);
    expect(stored.permissions).toEqual([]);
    expect(stored.principal.roles).toEqual([]);
    expect(stored.principal.permissions).toEqual([]);
  });
});
