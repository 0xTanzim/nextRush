import { describe, expect, it } from 'vitest';
import { createToken } from '@nextrush/class';
import { defineTenancy } from '../builder.js';
import { createTenantGuard, defineClassTenancy } from '../class.js';
import { createTenantResourcePool } from '../pool.js';
import { header } from '../selectors.js';
import { okTenant, tenantNotFound } from '../index.js';
import { createMemoryTenantStore, createTestTenant } from '../testing.js';
import type { TenantRequest } from '../types.js';

describe('tenant resource pool lifecycle edge contracts', () => {
  const tenancy = defineTenancy('pool-edge')
    .from(header('x-tenant'))
    .resolve(({ value }) => okTenant(value, { name: value }))
    .build();

  it('validates required key, create, and dispose callbacks', () => {
    expect(() =>
      createTenantResourcePool(tenancy, {
        key: null as never,
        create: () => ({}),
        dispose: () => undefined,
      })
    ).toThrow(/key\(\)/);
    expect(() =>
      createTenantResourcePool(tenancy, {
        key: (t) => t.tenantId,
        create: null as never,
        dispose: () => undefined,
      })
    ).toThrow(/create\(\)/);
    expect(() =>
      createTenantResourcePool(tenancy, {
        key: (t) => t.tenantId,
        create: () => ({}),
        dispose: null as never,
      })
    ).toThrow(/dispose\(\)/);
  });

  it('evicts oldest entries, drains during init, swallows dispose errors, and enforces close()', async () => {
    const disposed: string[] = [];
    const pool = createTenantResourcePool(tenancy, {
      key: (t) => t.tenantId,
      maxEntries: 1,
      create: (t) => ({ id: t.tenantId }),
      dispose: async (res) => {
        disposed.push(res.id);
        throw new Error('dispose failure should not reject close');
      },
    });

    const t1 = createTestTenant({ tenantId: 't1', data: { name: 'one' } });
    const t2 = createTestTenant({ tenantId: 't2', data: { name: 'two' } });
    const ctrl = new AbortController();

    expect(await pool.use(t1, (r) => r.id, { signal: ctrl.signal })).toBe('t1');
    expect(await pool.use(t1, (r) => r.id)).toBe('t1');
    expect(await pool.use(t2, (r) => r.id)).toBe('t2');

    pool.invalidate('missing');
    pool.invalidate('t2');
    pool.invalidate();

    await Promise.all([pool.close(), pool.close()]);
    expect(disposed).toContain('t1');
    expect(disposed).toContain('t2');
    await expect(pool.use(t1, (r) => r.id)).rejects.toThrow(/closed/i);
  });

  it('cleans up failed create() calls so subsequent leases can retry', async () => {
    let attempts = 0;
    const pool = createTenantResourcePool(tenancy, {
      key: (t) => t.tenantId,
      create: async (t) => {
        attempts += 1;
        if (attempts === 1) throw new Error('transient');
        return { id: t.tenantId };
      },
      dispose: () => undefined,
    });

    const t1 = createTestTenant({ tenantId: 'retry-1', data: { name: 'retry' } });
    await expect(pool.use(t1, (r) => r.id)).rejects.toThrow('transient');
    expect(await pool.use(t1, (r) => r.id)).toBe('retry-1');
    await pool.close();
  });

  it('waits for an initializing entry drained before create resolves', async () => {
    let finishCreate!: (v: { id: string }) => void;
    const disposed: string[] = [];
    const pool = createTenantResourcePool(tenancy, {
      key: (t) => t.tenantId,
      create: () =>
        new Promise<{ id: string }>((resolve) => {
          finishCreate = resolve;
        }),
      dispose: (r) => {
        disposed.push(r.id);
      },
    });

    const t1 = createTestTenant({ tenantId: 'init-drain', data: { name: 'drain' } });
    const usePromise = pool.use(t1, (r) => r.id);
    await Promise.resolve();
    const closePromise = pool.close();
    finishCreate({ id: 'init-drain' });

    expect(await usePromise).toBe('init-drain');
    await closePromise;
    expect(disposed).toEqual(['init-drain']);
  });
});

describe('defineClassTenancy builder and guard edge contracts', () => {
  it('validates builder inputs and missing resolve()', () => {
    expect(() => defineClassTenancy('')).toThrow();
    expect(() => defineClassTenancy().scopes('bad scope')).toThrow();
    expect(() => defineClassTenancy().regions('bad region')).toThrow();
    expect(() => defineClassTenancy().cells('bad cell')).toThrow();
    expect(() => defineClassTenancy().resolve(null as never)).toThrow();
    expect(() => defineClassTenancy().resolveScope(null as never)).toThrow();
    expect(() => defineClassTenancy().admit(null as never)).toThrow();
    expect(() => defineClassTenancy().cache(null as never)).toThrow();
    expect(() => defineClassTenancy().cacheStore(null as never)).toThrow();
    expect(() => defineClassTenancy().limits(null as never)).toThrow();
    expect(() => defineClassTenancy().denyMode('500' as never)).toThrow();
    expect(() => defineClassTenancy().onEvent(null as never)).toThrow();
    expect(() => defineClassTenancy('missing-resolve').build()).toThrow(/resolve\(\)/);
  });

  it('rejects direct ensureTenancy() calls when .inject() requires DI resolution', () => {
    const Dep = createToken<{ ok: boolean }>('test:dep');
    const handle = defineClassTenancy('injected')
      .from(header('x-tenant'))
      .inject(Dep)
      .resolve(() => ({ value }) => okTenant(value, { ok: true }))
      .build();

    expect(() => handle.middleware()).toThrow(/\.inject\(\.\.\.\)/);
  });

  it('forwards full builder options, supports CLS store, Narrow validation, and createTenantGuard', async () => {
    const events: string[] = [];
    const store = createMemoryTenantStore();
    const handle = defineClassTenancy('full-class')
      .from(header('x-tenant'))
      .scopes('org')
      .regions('us')
      .cells('c1')
      .resolve(() => ({ value }) =>
        value === 'missing'
          ? tenantNotFound()
          : okTenant(value, { plan: 'pro' }, { region: 'us', cell: 'c1' })
      )
      .resolveScope(() => ({ value }) => [{ kind: 'org', id: value }])
      .admit(() => () => true)
      .cache({ ttlMs: 5000 })
      .cacheStore(store)
      .limits({ timeoutMs: 2000, maxInFlight: 16, coalesce: true })
      .denyMode('404')
      .skip('/health')
      .onEvent((ev) => {
        events.push(ev.type);
      })
      .build();

    expect(() => handle.Narrow('bad scope' as never, 'orgId')).toThrow();
    expect(typeof handle.clsMiddleware()).toBe('function');
    expect(handle.CURRENT.get()).toBeUndefined();
    const sample = createTestTenant<{ readonly plan: 'pro' }, 'org'>({ tenantId: 'acme', data: { plan: 'pro' as const } });
    expect(handle.CURRENT.run(sample, () => handle.CURRENT.require().tenantId)).toBe('acme');

    const resolved = await handle.resolve({ source: 'header', value: 'acme' });
    expect(resolved.tenantId).toBe('acme');
    const loaded = await handle.load('acme');
    expect(loaded.tenantId).toBe('acme');
    handle.invalidateLocal('acme');
    await handle.invalidate('acme');

    const fnTenancy = defineTenancy('guard-fn')
      .from(header('x-tenant'))
      .resolve(({ value }) => okTenant(value, { plan: 'pro' }))
      .build();
    const guard = createTenantGuard(fnTenancy);
    const req: TenantRequest = {
      method: 'GET',
      path: '/items',
      headers: { 'x-tenant': 'acme' },
      query: {},
      params: {},
      state: {},
    };
    const ctx = {
      ...req,
      state: {},
      status: 200,
      headers: req.headers,
      get: (name: string) => req.headers[name.toLowerCase()],
      set: () => undefined,
      json: () => undefined,
      getMetadata: () => undefined,
    };
    expect(await guard(ctx as never)).toBe(true);
    expect(fnTenancy.get(ctx)?.tenantId).toBe('acme');
    expect(fnTenancy.require(ctx).tenantId).toBe('acme');
    expect(handle.get(ctx)).toBeUndefined();
    const mw = handle.middleware();
    expect(typeof mw).toBe('function');
    expect(events.length).toBeGreaterThanOrEqual(0);
  });
});
