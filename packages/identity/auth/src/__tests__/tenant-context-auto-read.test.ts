import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { LazyGuardContext, type RouteContext } from '@nextrush/class';
import { createApp } from '@nextrush/core';
import { errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import { TENANT_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import {
  abstain,
  authenticate,
  authorize,
  buildScopedFilter,
  createAuth,
  getAuth,
  normalizeScope,
  okAuth,
  requireAuth,
  requireScope,
  resolveAuthority,
  sanitizeClaims,
  setAuth,
  type AuthAuditEvent,
  type AuthProvider,
  type AuthorityResolverFn,
  type ScopeNode,
  type TenantScope,
} from '../index.js';
import { catchMiddlewareError, createMockContext, runMiddleware } from './_helpers.js';

const DENIED = { status: 403, code: 'AUTHZ_SCOPE_DENIED' };
const MASKED = { status: 404, code: 'NOT_FOUND' };

const ORG: ScopeNode = { kind: 'org', id: 'org-1' };
const TEAM: ScopeNode = { kind: 'team', id: 'team-1' };
const OTHER_TEAM: ScopeNode = { kind: 'team', id: 'team-2' };

function attachTenant(ctx: Context, tenantId: string, path: readonly ScopeNode[] = []): void {
  Object.defineProperty(ctx.state, TENANT_CONTEXT_KEY, {
    value: Object.freeze({ tenantId, path: Object.freeze([...path]), data: {}, source: 'subdomain' }),
    enumerable: false,
    configurable: true,
  });
}

function tenantCtx(tenantId: string, path: readonly ScopeNode[] = []): Context {
  const ctx = createMockContext();
  attachTenant(ctx, tenantId, path);
  return ctx;
}

function providerFor(scope?: TenantScope): AuthProvider {
  return {
    name: 'jwt',
    authenticate: () => okAuth({ id: 'user-1', roles: ['member'], permissions: ['read'], scope }),
  };
}

function authorityFor(scope: TenantScope, seen?: (Partial<TenantScope> | undefined)[]): AuthorityResolverFn {
  return ({ requested }) => {
    seen?.push(requested);
    return { status: 'active', scope, roles: ['member'], permissions: ['read'] };
  };
}

async function run(mw: Middleware, ctx: Context): Promise<{ reached: number; error: unknown }> {
  let reached = 0;
  const error = await catchMiddlewareError(mw, ctx, async () => {
    reached += 1;
  });
  return { reached, error };
}

async function expectAllowed(mw: Middleware, ctx: Context): Promise<void> {
  expect(await run(mw, ctx)).toEqual({ reached: 1, error: undefined });
}

async function expectDenied(
  mw: Middleware,
  ctx: Context,
  expected: { status: number; code: string } = DENIED
): Promise<void> {
  const outcome = await run(mw, ctx);
  expect(outcome.reached).toBe(0);
  expect(outcome.error).toMatchObject(expected);
}

function authedCtx(scope?: TenantScope): Context {
  const ctx = createMockContext();
  setAuth(ctx, okAuth({ id: 'user-1', provider: 'jwt', scope }).auth);
  return ctx;
}

describe('ambient tenant binding in resolveAuthority()', () => {
  it('passes the ambient tenant as requested scope and masks a cross-tenant mismatch over HTTP', async () => {
    const seen: (Partial<TenantScope> | undefined)[] = [];
    const events: AuthAuditEvent[] = [];
    const auth = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'tenant-a', path: [] }, seen),
      defaults: { crossTenantDenialMode: '404', onDecision: (e) => void events.push(e) },
    });

    const app = createApp({ router: createRouter() });
    app.use(errorHandler());
    app.use((ctx, next) => {
      const target = ctx.get('x-sim-tenant');
      if (target) attachTenant(ctx, target);
      return next();
    });
    app.get('/items', auth.protect(), (ctx) => {
      ctx.json({ tenantId: requireAuth(ctx).scope?.tenantId });
    });
    const handler = toFetchHandler(app);

    const okRes = await handler(
      new Request('http://localhost/items', { headers: { 'x-sim-tenant': 'tenant-a' } })
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ tenantId: 'tenant-a' });

    const crossRes = await handler(
      new Request('http://localhost/items', { headers: { 'x-sim-tenant': 'tenant-b' } })
    );
    expect(crossRes.status).toBe(404);
    expect(seen.map((s) => s?.tenantId)).toEqual(['tenant-a', 'tenant-b']);
    expect(events.filter((e) => e.decision === 'deny')).toMatchObject([
      { stage: 'authority', reasonCode: 'AUTHZ_SCOPE_DENIED', httpStatus: 404, crossTenant: true },
    ]);
  });

  it('keeps enforcing the ambient tenant when extractRequestedScope omits tenantId', async () => {
    const hints: readonly (Partial<TenantScope> | undefined)[] = [
      { metadata: { hint: 'ws-1' } },
      undefined,
      { tenantId: undefined, metadata: { hint: 'ws-1' } },
    ];
    for (const hint of hints) {
      const seen: (Partial<TenantScope> | undefined)[] = [];
      const auth = createAuth({
        provider: providerFor(),
        authority: authorityFor({ tenantId: 'tenant-a', path: [] }, seen),
        defaults: { extractRequestedScope: () => hint },
      });

      await expectDenied(auth.protect(), tenantCtx('tenant-b'));
      await expectDenied(auth.optional(), tenantCtx('tenant-b'));
      await expectDenied(auth.protect({ crossTenantDenialMode: '404' }), tenantCtx('tenant-b'), MASKED);
      await expectAllowed(auth.protect(), tenantCtx('tenant-a'));
      expect(seen).toHaveLength(4);
      expect(seen[0]).toEqual({ ...hint, tenantId: 'tenant-b' });
    }
  });

  it('denies an explicit hint for another tenant even when authority grants that tenant', async () => {
    const auth = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'override-tenant' }),
      defaults: { extractRequestedScope: () => ({ tenantId: 'override-tenant' }) },
    });
    await expectDenied(auth.protect(), tenantCtx('ambient-tenant'));
  });

  it('denies a mismatch from an async resolver without mutating the caller hint', async () => {
    const hint = { metadata: { workspace: 'ws-1' } };
    const ctx = authedCtx();
    attachTenant(ctx, 'tenant-b');
    const mw = resolveAuthority(
      async () => ({
        status: 'active',
        scope: { tenantId: 'tenant-a', path: [{ kind: 'workspace', id: 'ws-1' }] },
        roles: [],
        permissions: [],
      }),
      { extractRequestedScope: () => hint }
    );
    await expectDenied(mw, ctx);
    expect(hint).toEqual({ metadata: { workspace: 'ws-1' } });
    expect(requireAuth(ctx).scope).toBeUndefined();
  });

  it('forwards the ambient path unless the explicit hint overrides it', async () => {
    const seen: (Partial<TenantScope> | undefined)[] = [];
    const auth = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'tenant-a', path: [ORG] }, seen),
    });
    await expectAllowed(auth.protect(), tenantCtx('tenant-a', [ORG, TEAM]));
    await expectAllowed(
      auth.protect({ extractRequestedScope: () => ({ path: [ORG] }) }),
      tenantCtx('tenant-a', [ORG, TEAM])
    );
    expect(seen).toEqual([
      { tenantId: 'tenant-a', path: [ORG, TEAM] },
      { tenantId: 'tenant-a', path: [ORG] },
    ]);
  });

  it('allows a tenant-wide authority on a sub-scoped ambient tenant', async () => {
    const auth = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'tenant-a' }),
    });
    await expectAllowed(auth.protect(), tenantCtx('tenant-a', [ORG, TEAM]));
  });

  it('denies a divergent ambient path even when the explicit hint overrides it', async () => {
    const auth = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'tenant-a', path: [ORG, TEAM] }),
    });
    await expectDenied(auth.protect(), tenantCtx('tenant-a', [ORG, OTHER_TEAM]));
    await expectDenied(
      auth.protect({ extractRequestedScope: () => ({ path: [ORG] }) }),
      tenantCtx('tenant-a', [ORG, OTHER_TEAM])
    );
  });

  it('fails closed when the ambient tenant slot holds an unreadable tenant', async () => {
    const auth = createAuth({
      provider: providerFor({ tenantId: 'tenant-a' }),
      authority: authorityFor({ tenantId: 'tenant-a' }),
    });
    const bare = createAuth({ provider: providerFor({ tenantId: 'tenant-a' }) });
    for (const mw of [auth.protect(), bare.protect(), bare.optional()]) {
      const ctx = createMockContext();
      ctx.state[TENANT_CONTEXT_KEY] = { tenantId: 'tenant-a', path: [{ kind: 'org' }] };
      await expectDenied(mw, ctx);
    }
  });
});

describe('ambient tenant binding in the auth facade', () => {
  const auth = createAuth({ provider: providerFor({ tenantId: 'tenant-a' }) });

  it('denies a token scoped to another tenant when authority is omitted', async () => {
    await expectAllowed(auth.protect(), tenantCtx('tenant-a'));
    await expectAllowed(auth.optional(), tenantCtx('tenant-a'));
    await expectDenied(auth.protect(), tenantCtx('tenant-b'));
    await expectDenied(auth.protect(() => true), tenantCtx('tenant-b'));
    await expectDenied(auth.optional(), tenantCtx('tenant-b'));
  });

  it('masks and audits the mismatch under crossTenantDenialMode 404', async () => {
    const events: AuthAuditEvent[] = [];
    const masked = createAuth({
      provider: providerFor({ tenantId: 'tenant-a' }),
      defaults: { crossTenantDenialMode: '404', onDecision: (e) => void events.push(e) },
    });
    await expectDenied(masked.protect(), tenantCtx('tenant-b'), MASKED);
    await expectDenied(masked.optional(), tenantCtx('tenant-b'), MASKED);
    await expectDenied(auth.protect({ crossTenantDenialMode: '404' }), tenantCtx('tenant-b'), MASKED);
    await expectDenied(auth.optional({ crossTenantDenialMode: '404' }), tenantCtx('tenant-b'), MASKED);
    const denial = { decision: 'deny', reasonCode: 'AUTHZ_SCOPE_DENIED', httpStatus: 404, crossTenant: true };
    expect(events.filter((e) => e.decision === 'deny')).toMatchObject([denial, denial]);
  });

  it('denies unscoped tokens on ambient tenants while leaving anonymous optional requests unaffected', async () => {
    const unscoped = createAuth({ provider: providerFor() });
    await expectDenied(unscoped.protect(), tenantCtx('tenant-b'));
    await expectDenied(unscoped.optional(), tenantCtx('tenant-b'));
    await expectAllowed(unscoped.protect({ allowCrossTenantAmbient: true }), tenantCtx('tenant-b'));
    const anonymous = createAuth({ provider: { name: 'jwt', authenticate: () => abstain() } });
    await expectAllowed(anonymous.optional(), tenantCtx('tenant-b'));
  });

  it('rechecks authority resolved by an earlier auth.optional() against a later ambient tenant', async () => {
    const seen: (Partial<TenantScope> | undefined)[] = [];
    const withAuthority = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'tenant-a' }, seen),
    });

    const crossCtx = createMockContext();
    await expectAllowed(withAuthority.optional(), crossCtx);
    expect(requireAuth(crossCtx).authoritySource).toBe('authority');
    attachTenant(crossCtx, 'tenant-b');
    await expectDenied(withAuthority.protect(), crossCtx);
    await expectDenied(withAuthority.protect({ crossTenantDenialMode: '404' }), crossCtx, MASKED);
    await expectAllowed(withAuthority.protect({ allowCrossTenantAmbient: true }), crossCtx);

    const sameCtx = createMockContext();
    await expectAllowed(withAuthority.optional(), sameCtx);
    attachTenant(sameCtx, 'tenant-a');
    await expectAllowed(withAuthority.protect(), sameCtx);
    expect(seen).toHaveLength(2);
  });

  it('rechecks a reused token scope against a later ambient tenant', async () => {
    const ctx = createMockContext();
    await expectAllowed(auth.optional(), ctx);
    attachTenant(ctx, 'tenant-b');
    await expectDenied(auth.protect(), ctx);
  });

  it('requires one-way path prefix containment for token scopes', async () => {
    const scoped = createAuth({ provider: providerFor({ tenantId: 'tenant-a', path: [ORG, TEAM] }) });
    await expectDenied(scoped.protect(), tenantCtx('tenant-a', [ORG]));
    await expectAllowed(scoped.protect(), tenantCtx('tenant-a', [ORG, TEAM, { kind: 'desk', id: 'd-1' }]));
    await expectDenied(scoped.protect(), tenantCtx('tenant-a', [ORG, OTHER_TEAM]));
    await expectDenied(scoped.optional(), tenantCtx('tenant-a', [{ kind: 'region', id: 'org-1' }]));
  });

  it('skips ambient enforcement only for routes that set allowCrossTenantAmbient', async () => {
    await expectAllowed(auth.protect({ allowCrossTenantAmbient: true }), tenantCtx('tenant-b'));
    await expectAllowed(auth.optional({ allowCrossTenantAmbient: true }), tenantCtx('tenant-b'));
    await expectAllowed(
      auth.protect({ evaluate: () => true, allowCrossTenantAmbient: true }),
      tenantCtx('tenant-b')
    );
    await expectDenied(auth.protect({ allowCrossTenantAmbient: false }), tenantCtx('tenant-b'));

    const seen: (Partial<TenantScope> | undefined)[] = [];
    const withAuthority = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 'override-tenant' }, seen),
      defaults: { extractRequestedScope: () => ({ tenantId: 'override-tenant' }) },
    });
    await expectAllowed(
      withAuthority.protect({ allowCrossTenantAmbient: true }),
      tenantCtx('ambient-tenant')
    );
    await expectAllowed(
      withAuthority.optional({ allowCrossTenantAmbient: true }),
      tenantCtx('ambient-tenant')
    );
    expect(seen).toEqual([{ tenantId: 'override-tenant' }, { tenantId: 'override-tenant' }]);

    const direct = authedCtx();
    attachTenant(direct, 'ambient-tenant');
    await expectAllowed(
      resolveAuthority(authorityFor({ tenantId: 'override-tenant' }), { allowCrossTenantAmbient: true }),
      direct
    );
  });

  it('enforces the binding and forwards raw and ip through LazyGuardContext', async () => {
    const ctx = tenantCtx('tenant-b');
    const guardCtx = new LazyGuardContext(ctx as unknown as RouteContext);
    expect(guardCtx.raw).toBe(ctx.raw);
    expect(guardCtx.ip).toBe('127.0.0.1');
    await expect(
      runMiddleware(auth.protect(), guardCtx as unknown as Context, async () => {})
    ).rejects.toMatchObject(DENIED);
  });
});

describe('scope path validation and containment', () => {
  it('copies and freezes every path node', () => {
    const node = { kind: 'org', id: 'org-1' };
    const input = [node];
    const scope = normalizeScope({ tenantId: 'tenant-a', path: input });
    node.id = 'tampered';
    input.push({ kind: 'team', id: 'x' });
    expect(scope.path).toEqual([ORG]);
    expect(Object.isFrozen(scope.path)).toBe(true);
    expect(Object.isFrozen(scope.path?.[0])).toBe(true);
  });

  it('rejects malformed paths and invalid path nodes', () => {
    const invalid: readonly unknown[] = [
      null,
      'org/org-1',
      { kind: 'org', id: 'org-1' },
      [null],
      [{ kind: '', id: 'org-1' }],
      [{ kind: 'org', id: '  ' }],
      [{ kind: '__proto__', id: 'org-1' }],
      [{ kind: 'org', id: 'constructor' }],
      [{ kind: 'org', id: 7 }],
      [{ kind: 'org' }],
    ];
    for (const path of invalid) {
      expect(() => normalizeScope({ tenantId: 'tenant-a', path } as unknown as TenantScope)).toThrow(
        expect.objectContaining(DENIED)
      );
    }
  });

  it('checks path containment in requireScope() and resolveAuthority()', async () => {
    const canonical: TenantScope = { tenantId: 'tenant-a', path: [ORG, TEAM] };
    const authority = (path: unknown): Middleware =>
      resolveAuthority(authorityFor(canonical), {
        extractRequestedScope: () => ({ path }) as Partial<TenantScope>,
      });
    const guard = (path: unknown): Middleware =>
      authorize(requireScope({ tenantId: 'tenant-a', path } as Partial<TenantScope>));

    for (const build of [authority, guard]) {
      await expectAllowed(build([ORG, TEAM]), authedCtx(canonical));
      await expectAllowed(build([ORG, TEAM, { kind: 'desk', id: 'd-1' }]), authedCtx(canonical));
      await expectDenied(build([ORG]), authedCtx(canonical));
      await expectDenied(build([]), authedCtx(canonical));
      await expectDenied(build([ORG, OTHER_TEAM]), authedCtx(canonical));
      await expectDenied(build('org/org-1'), authedCtx(canonical));
      await expectDenied(build([{ kind: 'org', id: '' }]), authedCtx(canonical));
    }
    await expectDenied(authorize(requireScope({ path: [] })), authedCtx(canonical));
  });

  it('denies unknown scope fields in requireScope() and resolveAuthority()', async () => {
    const canonical: TenantScope = { tenantId: 'tenant-a' };
    const target = { tenantId: 'tenant-a', regionId: 'eu' } as Partial<TenantScope>;

    await expectDenied(authorize(requireScope(target)), authedCtx(canonical));
    await expectDenied(authorize(requireScope(() => target)), authedCtx(canonical));

    const mw = resolveAuthority(authorityFor(canonical), { extractRequestedScope: () => target });
    await expectDenied(mw, authedCtx());
    const withAmbient = authedCtx();
    attachTenant(withAmbient, 'tenant-a');
    await expectDenied(mw, withAmbient);

    await expectAllowed(
      authorize(requireScope({ tenantId: 'tenant-a', metadata: { note: 'ignored' } })),
      authedCtx(canonical)
    );
  });

  it('property: any unknown own key denies an otherwise matching scope', async () => {
    const known = new Set(['tenantId', 'path', 'metadata']);
    const canonical: TenantScope = { tenantId: 'tenant-a' };
    const keyArb = fc
      .oneof(fc.constantFrom('regionId', 'orgId', 'branchId', 'workspaceId', '__proto__', 'constructor', 'toString', 'tenant_id'), fc.string())
      .filter((key) => !known.has(key));
    void fc.assert(
      fc.property(keyArb, (key) => {
        const target = { tenantId: 'tenant-a', [key]: 'value' } as Partial<TenantScope>;
        const unsupported = { ...DENIED, message: 'Scope contains unsupported field' };
        expect(() => normalizeScope(target as TenantScope)).toThrow(expect.objectContaining(unsupported));
        expect(() => authorize(requireScope(target))(authedCtx(canonical), async () => {})).toThrow(
          expect.objectContaining(unsupported)
        );
        const mw = resolveAuthority(authorityFor(canonical), { extractRequestedScope: () => target });
        expect(() => mw(authedCtx(), async () => {})).toThrow(expect.objectContaining(unsupported));
      }),
      { seed: 20261231, numRuns: 40 }
    );
  });
});

describe('sanitizeClaims reference handling', () => {
  it('preserves shared non-cyclic references in objects, arrays, and passthrough values', () => {
    const shared = { tier: 'pro' };
    const list = ['a'];
    const at = new Date(0);
    const clean = sanitizeClaims({ a: shared, b: shared, c: list, d: [list, shared], e: at, f: at });
    expect({ ...clean }).toEqual({
      a: { tier: 'pro' },
      b: { tier: 'pro' },
      c: ['a'],
      d: [['a'], { tier: 'pro' }],
      e: at,
      f: at,
    });
  });

  it('still drops cyclic references', () => {
    const root: Record<string, unknown> = {};
    const child: Record<string, unknown> = { root };
    const list: unknown[] = [];
    child.self = child;
    list.push(list);
    root.child = child;
    root.list = list;
    const clean = sanitizeClaims(root);
    expect(clean.child).toEqual({ root: undefined, self: undefined });
    expect(clean.list).toEqual([undefined]);
  });

  it('reuses one frozen copy per shared subtree so a 30-level DAG stays linear', () => {
    const shared = { leaf: true };
    const probe = sanitizeClaims({ a: shared, b: shared });
    expect(probe.a).toBe(probe.b);
    expect(Object.isFrozen(probe.a)).toBe(true);

    let node: Record<string, unknown> = { leaf: true };
    for (let level = 0; level < 30; level++) node = { left: node, right: node };
    let elapsed = Number.POSITIVE_INFINITY;
    let clean: Readonly<Record<string, unknown>> = {};
    for (let attempt = 0; attempt < 5 && elapsed >= 10; attempt++) {
      const started = performance.now();
      clean = sanitizeClaims({ root: node });
      elapsed = Math.min(elapsed, performance.now() - started);
    }
    expect(elapsed).toBeLessThan(10);

    let cursor = clean.root as Record<string, unknown>;
    for (let level = 0; level < 30; level++) {
      expect(cursor.left).toBe(cursor.right);
      cursor = cursor.left as Record<string, unknown>;
    }
    expect(cursor).toEqual({ leaf: true });
  });

  it('drops values nested deeper than 32 levels', () => {
    let node: Record<string, unknown> = { leaf: true };
    for (let level = 0; level < 100; level++) node = { next: node };
    let cursor: unknown = sanitizeClaims({ next: node }).next;
    let depth = 0;
    while (typeof cursor === 'object' && cursor !== null) {
      depth += 1;
      cursor = (cursor as Record<string, unknown>).next;
    }
    expect(depth).toBe(32);
  });
});

function tokenFor(scope?: TenantScope) {
  return okAuth({ id: 'user-1', provider: 'jwt', scope }).auth;
}

function inherit(proto: object, own: object = {}): TenantScope {
  return Object.assign(Object.create(proto) as object, own) as TenantScope;
}

describe('ambient tenant binding in standalone auth stages', () => {
  const scope: TenantScope = { tenantId: 'tenant-a' };
  const provider = providerFor(scope);
  const allow = (): boolean => true;

  it('authenticate() denies a cross-tenant token before storing it', async () => {
    await expectAllowed(authenticate(provider), tenantCtx('tenant-a'));
    for (const mode of ['required', 'optional'] as const) {
      const ctx = tenantCtx('tenant-b');
      await expectDenied(authenticate(provider, { mode }), ctx);
      expect(getAuth(ctx)).toBeUndefined();
    }
    const events: AuthAuditEvent[] = [];
    await expectDenied(
      authenticate(provider, { crossTenantDenialMode: '404', onDecision: (e) => void events.push(e) }),
      tenantCtx('tenant-b'),
      MASKED
    );
    expect(events).toMatchObject([
      { stage: 'authenticate', decision: 'deny', reasonCode: 'AUTHZ_SCOPE_DENIED', httpStatus: 404, crossTenant: true },
    ]);
  });

  it('setAuth() denies a cross-tenant scope and keeps the previous auth', () => {
    const ctx = tenantCtx('tenant-b');
    expect(() => setAuth(ctx, tokenFor(scope))).toThrow(expect.objectContaining(DENIED));
    expect(getAuth(ctx)).toBeUndefined();
    const kept = setAuth(ctx, tokenFor({ tenantId: 'tenant-b' }));
    expect(() => setAuth(ctx, tokenFor(scope), { replace: true })).toThrow(expect.objectContaining(DENIED));
    expect(getAuth(ctx)).toBe(kept);
    expect(() => setAuth(tenantCtx('tenant-b'), tokenFor())).toThrow(expect.objectContaining(DENIED));
    expect(
      setAuth(tenantCtx('tenant-b'), tokenFor(), { allowCrossTenantAmbient: true }).scope
    ).toBeUndefined();
  });

  it('authorize() denies a later ambient tenant without running the evaluator', async () => {
    const ctx = authedCtx(scope);
    attachTenant(ctx, 'tenant-b');
    let evaluated = 0;
    const evaluator = (): boolean => {
      evaluated += 1;
      return true;
    };
    await expectDenied(authorize(evaluator), ctx);
    await expectDenied(authorize(evaluator, { crossTenantDenialMode: '404' }), ctx, MASKED);
    expect(evaluated).toBe(0);
    await expectAllowed(authorize(evaluator, { allowCrossTenantAmbient: true }), ctx);
    expect(evaluated).toBe(1);
  });

  it('downstream authorize() honors an outer opt-out for that auth context only', async () => {
    const withAuthority = createAuth({ provider, authority: authorityFor(scope) });
    const tokenOnly = createAuth({ provider });
    const outer: readonly Middleware[] = [
      authenticate(provider, { allowCrossTenantAmbient: true }),
      tokenOnly.optional({ allowCrossTenantAmbient: true }),
      tokenOnly.protect({ allowCrossTenantAmbient: true }),
      withAuthority.optional({ allowCrossTenantAmbient: true }),
      withAuthority.protect({ allowCrossTenantAmbient: true }),
    ];
    for (const mw of outer) {
      const ctx = tenantCtx('tenant-b');
      await expectAllowed(mw, ctx);
      await expectAllowed(authorize(allow), ctx);
      await expectDenied(authorize(allow, { allowCrossTenantAmbient: false }), ctx);
      for (const key of Object.getOwnPropertySymbols(ctx.state)) {
        expect(Object.getOwnPropertyDescriptor(ctx.state, key)?.enumerable).toBe(false);
      }
    }

    const ctx = tenantCtx('tenant-b');
    setAuth(ctx, tokenFor(scope), { allowCrossTenantAmbient: true });
    await expectAllowed(authorize(allow), ctx);
    setAuth(ctx, tokenFor({ tenantId: 'tenant-b' }), { replace: true });
    attachTenant(ctx, 'tenant-c');
    await expectDenied(authorize(allow), ctx);

    const reused = authedCtx(scope);
    attachTenant(reused, 'tenant-b');
    await expectAllowed(tokenOnly.protect({ allowCrossTenantAmbient: true }), reused);
    await expectAllowed(authorize(allow), reused);
  });

  it('lets facade authority replace a stale token scope without exposing the stale token', async () => {
    const observed: unknown[] = [];
    const authority: AuthorityResolverFn = ({ ctx, auth, requested }) => {
      observed.push([auth.scope?.tenantId, getAuth(ctx)]);
      return { status: 'active', scope: { tenantId: requested?.tenantId ?? 'none' }, roles: [], permissions: [] };
    };
    const auth = createAuth({ provider, authority });
    for (const mw of [auth.protect(), auth.optional()]) {
      const ctx = tenantCtx('tenant-b');
      await expectAllowed(mw, ctx);
      expect(requireAuth(ctx).scope).toEqual({ tenantId: 'tenant-b' });
    }
    expect(observed).toEqual([
      ['tenant-a', undefined],
      ['tenant-a', undefined],
    ]);
  });

  it('never leaves a denied token in ctx.state after a facade denial', async () => {
    const resolvers: readonly AuthorityResolverFn[] = [
      authorityFor(scope),
      () => ({ status: 'not_member' }),
      async () => ({ status: 'inactive' }),
      () => {
        throw new TypeError('down');
      },
    ];
    const instances = [
      createAuth({ provider }),
      ...resolvers.map((authority) => createAuth({ provider, authority })),
    ];
    for (const auth of instances) {
      for (const mw of [auth.protect(), auth.optional()]) {
        const ctx = tenantCtx('tenant-b');
        expect((await run(mw, ctx)).reached).toBe(0);
        expect(getAuth(ctx)).toBeUndefined();
      }
    }
  });

  it('auth.optional() does not touch ctx.state before the provider answers', async () => {
    let reads = 0;
    let readsBeforeAuth = -1;
    const ctx = createMockContext();
    const state = ctx.state;
    Object.defineProperty(ctx, 'state', {
      get: () => {
        reads += 1;
        return state;
      },
    });
    const auth = createAuth({
      provider: {
        name: 'jwt',
        authenticate: () => {
          readsBeforeAuth = reads;
          return abstain();
        },
      },
    });
    await expectAllowed(auth.optional(), ctx);
    expect(readsBeforeAuth).toBe(0);
  });

  it('fails closed on every malformed ambient tenant slot', async () => {
    const malformed: readonly unknown[] = [
      null,
      'tenant-a',
      {},
      { id: 'tenant-a' },
      inherit({ tenantId: 'tenant-a' }),
      { tenantId: 'tenant-a\u0000' },
      { tenantId: 'tenant-a', path: Array.from({ length: 17 }, () => ORG) },
    ];
    const tokenOnly = createAuth({ provider });
    const withAuthority = createAuth({ provider, authority: authorityFor(scope) });
    for (const value of malformed) {
      const fresh = (): Context => {
        const ctx = createMockContext();
        ctx.state[TENANT_CONTEXT_KEY] = value;
        return ctx;
      };
      const later = (): Context => {
        const ctx = authedCtx(scope);
        ctx.state[TENANT_CONTEXT_KEY] = value;
        return ctx;
      };
      expect(() => setAuth(fresh(), tokenFor(scope))).toThrow(expect.objectContaining(DENIED));
      await expectDenied(authenticate(provider), fresh());
      await expectDenied(tokenOnly.optional(), fresh());
      await expectDenied(withAuthority.protect(), fresh());
      await expectDenied(authorize(allow), later());
      await expectDenied(authorize(allow, { crossTenantDenialMode: '404' }), later(), MASKED);
      await expectDenied(withAuthority.protect({ crossTenantDenialMode: '404' }), fresh(), MASKED);
      await expectDenied(tokenOnly.optional({ crossTenantDenialMode: '404' }), fresh(), MASKED);
    }
    const empty = createMockContext();
    empty.state[TENANT_CONTEXT_KEY] = undefined;
    await expectAllowed(authenticate(provider), empty);
  });

  it('forwards originalPath through LazyGuardContext', () => {
    const ctx = Object.assign(createMockContext({ path: '/t/abc' }), { originalPath: '/t/AbC' });
    const guardCtx = new LazyGuardContext(ctx as unknown as RouteContext);
    expect(guardCtx.originalPath).toBe('/t/AbC');
  });
});

describe('one-way scope containment', () => {
  const ws: ScopeNode = { kind: 'workspace', id: 'ws-1' };
  const signal = new AbortController().signal;
  const ctx = createMockContext();
  const allows = (grant: TenantScope, target: Partial<TenantScope>): boolean =>
    requireScope(target).evaluate(ctx, tokenFor(grant), signal) === true;

  it('rejects a narrower grant against a broader target', async () => {
    const grant = { tenantId: 't', path: [ORG, ws] };
    await expectDenied(authorize(requireScope({ tenantId: 't', path: [ORG] })), authedCtx(grant));
    expect(allows(grant, { tenantId: 't' })).toBe(false);
    expect(allows({ tenantId: 't', path: [ORG] }, grant)).toBe(true);
    expect(allows({ tenantId: 't' }, grant)).toBe(true);
    expect(allows({ tenantId: 't', path: [] }, grant)).toBe(true);
  });

  it('requires tenantId alongside a target path', async () => {
    await expectDenied(authorize(requireScope({ path: [ORG] })), authedCtx({ tenantId: 'tenant-b' }));
    expect(allows({ tenantId: 'tenant-b', path: [ORG] }, { path: [ORG] })).toBe(false);
  });

  it('property: a grant covers a target only when it is an ancestor or equal', () => {
    const pathArb = fc.array(
      fc.record({ kind: fc.constantFrom('k', 'm'), id: fc.constantFrom('1', '2') }),
      { maxLength: 4 }
    );
    const encode = (path: readonly ScopeNode[]): string => path.map((n) => `${n.kind}:${n.id}/`).join('');
    void fc.assert(
      fc.property(pathArb, pathArb, (grant, target) => {
        expect(allows({ tenantId: 't', path: grant }, { tenantId: 't', path: target })).toBe(
          encode(target).startsWith(encode(grant))
        );
      }),
      { seed: 20261231, numRuns: 150 }
    );
  });

  it('rejects narrow-to-broad authority paths against broader ambient paths', async () => {
    const auth = createAuth({
      provider: providerFor(),
      authority: authorityFor({ tenantId: 't', path: [ORG, ws] }),
    });
    await expectDenied(auth.protect(), tenantCtx('t', [ORG]));
  });

  it('rejects removed legacy sub-tenant fields', async () => {
    const grant = { tenantId: 't', orgId: 'org-1' } as unknown as TenantScope;
    expect(() => normalizeScope(grant)).toThrow(expect.objectContaining(DENIED));
    await expectDenied(
      createAuth({ provider: providerFor(), authority: () => ({ status: 'active', scope: grant, roles: [], permissions: [] }) }).protect(),
      tenantCtx('t', [ORG])
    );
    expect(() => allows({ tenantId: 't', workspaceId: 'ws-1' } as unknown as TenantScope, { tenantId: 't', path: [ORG] })).toThrow(expect.objectContaining(DENIED));
  });
});

describe('strict scope shape', () => {
  it('normalizeScope() rejects unknown and inherited scope fields', () => {
    const invalid: readonly TenantScope[] = [
      { tenantId: 't', regionId: 'eu' } as TenantScope,
      { tenantId: 't', orgId: 'o' } as TenantScope,
      { tenantId: 't', branchId: 'b' } as TenantScope,
      { tenantId: 't', workspaceId: 'w' } as TenantScope,
      inherit({ tenantId: 't' }),
      inherit({ path: [ORG] }, { tenantId: 't' }),
      inherit({ metadata: {} }, { tenantId: 't' }),
      { tenantId: 't', path: Array.from({ length: 17 }, () => ORG) },
    ];
    for (const scope of invalid) {
      expect(() => normalizeScope(scope)).toThrow(expect.objectContaining(DENIED));
    }
    const bare = Object.assign(Object.create(null) as object, { tenantId: 't' }) as TenantScope;
    expect(normalizeScope(bare)).toEqual({ tenantId: 't' });
  });

  it('denies inherited fields on requireScope() targets and authority hints', async () => {
    const target = inherit({ path: [ORG] }, { tenantId: 't' });
    await expectDenied(authorize(requireScope(target)), authedCtx({ tenantId: 't' }));
    const mw = resolveAuthority(authorityFor({ tenantId: 't' }), { extractRequestedScope: () => target });
    await expectDenied(mw, authedCtx());
    const withAmbient = authedCtx();
    attachTenant(withAmbient, 't');
    await expectDenied(mw, withAmbient);
  });
});

describe('buildScopedFilter() path anchors', () => {
  const scope: TenantScope = { tenantId: 't', path: [ORG, TEAM] };
  const pathFieldMap = { org: 'org_id', team: 'team_id' };
  const invalid = expect.objectContaining({ code: 'AUTHZ_CONSTRAINT_INVALID' });

  it('anchors every path node after the tenant anchor', () => {
    const filter = buildScopedFilter(scope, [{ field: 'status', op: 'eq', value: 'open' }], {
      allowedFields: ['status'],
      pathFieldMap,
    });
    expect(filter).toEqual([
      { field: 'tenantId', op: 'eq', value: 't' },
      { field: 'org_id', op: 'eq', value: 'org-1' },
      { field: 'team_id', op: 'eq', value: 'team-1' },
      { field: 'status', op: 'eq', value: 'open' },
    ]);
    expect(filter.every((c) => Object.isFrozen(c))).toBe(true);
    expect(buildScopedFilter(scope, [], { allowedFields: [] })).toEqual([
      { field: 'tenantId', op: 'eq', value: 't' },
    ]);
  });

  it('rejects unmapped kinds, unsafe mappings, and overrides of anchored fields', () => {
    const maps: readonly Record<string, string>[] = [
      { org: 'org_id' },
      Object.assign(Object.create({ team: 'team_id' }) as Record<string, string>, { org: 'org_id' }),
      { org: 'org_id', team: '__proto__' },
      { org: 'org_id', team: '' },
      { org: 'org_id', team: 'tenantId' },
      { org: 'same', team: 'same' },
    ];
    for (const map of maps) {
      expect(() => buildScopedFilter(scope, [], { allowedFields: [], pathFieldMap: map })).toThrow(invalid);
    }
    expect(() =>
      buildScopedFilter(scope, [{ field: 'org_id', op: 'eq', value: 'org-2' }], {
        allowedFields: ['org_id'],
        pathFieldMap,
      })
    ).toThrow(invalid);
  });
});
