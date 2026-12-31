import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { NextRushError, errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { authenticate, resolveAuthority, setAuth } from '../index.js';
import { authClsMiddleware, createAuthClsStore } from '../cls.js';
import { createTestAuthContext, mockAuthProvider, mockAuthorityResolver } from '../testing.js';
import { createMockContext } from './_helpers.js';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('@nextrush/auth/cls concurrency isolation and fail-closed scope checks', () => {
  it('fails closed with NextRushError when reading CLS auth outside an active request scope', () => {
    const authCls = createAuthClsStore();

    expect(authCls.isActive()).toBe(false);
    expect(authCls.get()).toBeUndefined();
    expect(authCls.getScope()).toBeUndefined();

    let requireErr: unknown;
    try {
      authCls.require();
    } catch (err) {
      requireErr = err;
    }
    expect(requireErr).toBeInstanceOf(NextRushError);
    expect((requireErr as NextRushError).code).toBe('AUTH_CLS_CONTEXT_NOT_ACTIVE');
    expect((requireErr as NextRushError).status).toBe(500);

    let getOrThrowErr: unknown;
    try {
      authCls.getOrThrow();
    } catch (err) {
      getOrThrowErr = err;
    }
    expect(getOrThrowErr).toBeInstanceOf(NextRushError);
    expect((getOrThrowErr as NextRushError).code).toBe('AUTH_CLS_CONTEXT_NOT_ACTIVE');

    let scopeErr: unknown;
    try {
      authCls.requireScope();
    } catch (err) {
      scopeErr = err;
    }
    expect(scopeErr).toBeInstanceOf(NextRushError);
    expect((scopeErr as NextRushError).code).toBe('AUTH_CLS_CONTEXT_NOT_ACTIVE');
  });

  it('isolates actorId, tenantId, and branchId across 50 interleaved concurrent async requests', async () => {
    const authCls = createAuthClsStore();
    const provider = mockAuthProvider((ctx) => {
      const id = ctx.get('x-actor-id');
      if (id === undefined) return { status: 'abstain' };
      return {
        status: 'authenticated',
        auth: createTestAuthContext({
          provider: 'test-header',
          principal: { id, roles: ['member'], permissions: ['read'] },
        }),
      };
    });
    const resolver = mockAuthorityResolver(({ ctx }) => ({
      status: 'active',
      scope: {
        tenantId: ctx.get('x-tenant-id') ?? 'missing-tenant',
        path: [{ kind: 'branch', id: ctx.get('x-branch-id') ?? 'missing-branch' }],
      },
      roles: ['member'],
      permissions: ['read'],
    }));

    const app = createApp({ router: createRouter() });
    app.use(errorHandler({ logMinStatus: 500 }));
    app.get(
      '/whoami',
      authenticate(provider),
      resolveAuthority(resolver),
      authClsMiddleware(authCls),
      async (ctx) => {
        const idx = Number(ctx.get('x-idx') ?? '0');
        const before = authCls.require();
        const beforeScope = authCls.requireScope();

        await delay(((50 - idx) % 7) + 1);
        const mid = await Promise.resolve().then(() => ({
          actorId: authCls.require().principal.id,
          tenantId: authCls.requireScope().tenantId,
          branchId: authCls.requireScope().path?.[0]?.id,
        }));

        await delay((idx % 5) + 1);
        const after = authCls.require();
        const afterScope = authCls.requireScope();

        ctx.json({
          frozen: Object.isFrozen(after),
          before: {
            actorId: before.principal.id,
            tenantId: beforeScope.tenantId,
            branchId: beforeScope.path?.[0]?.id,
          },
          mid,
          after: {
            actorId: after.principal.id,
            tenantId: afterScope.tenantId,
            branchId: afterScope.path?.[0]?.id,
          },
        });
      }
    );

    await app.ready();
    const handler = toFetchHandler(app);

    const requests = Array.from({ length: 50 }, (_, idx) => {
      const expected = {
        actorId: `actor-${String(idx)}`,
        tenantId: `tenant-${String(idx % 5)}`,
        branchId: `branch-${String(idx)}`,
      };
      return Promise.resolve(
        handler(
          new Request('http://localhost/whoami', {
            headers: {
              'x-idx': String(idx),
              'x-actor-id': expected.actorId,
              'x-tenant-id': expected.tenantId,
              'x-branch-id': expected.branchId,
            },
          })
        )
      ).then(async (res) => ({
        status: res.status,
        expected,
        body: (await res.json()) as {
          frozen: boolean;
          before: typeof expected;
          mid: typeof expected;
          after: typeof expected;
        },
      }));
    });

    const results = await Promise.all(requests);
    expect(results).toHaveLength(50);
    for (const r of results) {
      expect(r.status).toBe(200);
      expect(r.body.frozen).toBe(true);
      expect(r.body.before).toEqual(r.expected);
      expect(r.body.mid).toEqual(r.expected);
      expect(r.body.after).toEqual(r.expected);
    }

    expect(authCls.isActive()).toBe(false);
  });

  it('fails closed inside an active scope when auth or scope is missing, and cleans up after rejection', async () => {
    const authCls = createAuthClsStore();
    const mw = authClsMiddleware(authCls);

    const emptyCtx = createMockContext();
    await mw(emptyCtx, async () => {
      expect(authCls.isActive()).toBe(true);
      expect(authCls.get()).toBeUndefined();
      expect(() => authCls.require()).toThrow(NextRushError);
      try {
        authCls.require();
      } catch (err) {
        expect((err as NextRushError).status).toBe(401);
        expect((err as NextRushError).code).toBe('AUTH_REQUIRED');
      }
      try {
        authCls.getOrThrow();
      } catch (err) {
        expect((err as NextRushError).status).toBe(401);
        expect((err as NextRushError).code).toBe('AUTH_REQUIRED');
      }
    });

    const unauthCtx = createMockContext();
    setAuth(unauthCtx, { status: 'unauthenticated', authenticated: false, reason: 'anon' });
    await mw(unauthCtx, async () => {
      expect(authCls.get()?.status).toBe('unauthenticated');
      expect(() => authCls.require()).toThrow(NextRushError);
    });

    const noScopeCtx = createMockContext();
    setAuth(noScopeCtx, createTestAuthContext({ principal: { id: 'u-noscope' } }));
    await mw(noScopeCtx, async () => {
      expect(authCls.require().principal.id).toBe('u-noscope');
      try {
        authCls.requireScope();
        throw new Error('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(NextRushError);
        expect((err as NextRushError).status).toBe(403);
        expect((err as NextRushError).code).toBe('AUTHZ_SCOPE_DENIED');
      }
    });

    const failCtx = createMockContext();
    setAuth(failCtx, createTestAuthContext({ principal: { id: 'u-boom' } }));
    await expect(
      mw(failCtx, async () => {
        await delay(1);
        throw new Error('downstream failure');
      })
    ).rejects.toThrow('downstream failure');

    expect(authCls.isActive()).toBe(false);
    expect(() => authCls.require()).toThrow(NextRushError);
  });

  it('freezes auth passed directly to store.run() without mutating caller input', () => {
    const authCls = createAuthClsStore();
    const raw = createTestAuthContext({ principal: { id: 'u-run' }, scope: { tenantId: 't-run' } });
    const unfrozen = {
      ...raw,
      principal: { ...raw.principal, roles: ['a'], permissions: ['b'], claims: { k: 'v' } },
      roles: ['a'],
      permissions: ['b'],
      scope: { tenantId: 't-run' },
    };

    const observed = authCls.run(unfrozen, () => {
      const stored = authCls.require();
      expect(Object.isFrozen(stored)).toBe(true);
      expect(Object.isFrozen(stored.principal)).toBe(true);
      expect(Object.isFrozen(stored.scope)).toBe(true);
      return stored.principal.id;
    });

    expect(observed).toBe('u-run');
    expect(Object.isFrozen(unfrozen)).toBe(false);
    expect(authCls.isActive()).toBe(false);
  });
});
