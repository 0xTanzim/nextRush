import { describe, expect, it, vi } from 'vitest';
import { defineTenancy } from '../builder.js';
import { isTenantError } from '../errors.js';
import { createTenantResourcePool } from '../pool.js';
import { header } from '../selectors.js';
import { createTestTenant } from '../testing.js';
import { okTenant } from '../types.js';

function createDeferred<T = undefined>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTenancy(name: string) {
  return defineTenancy(name)
    .from(header('x-tenant-id'))
    .resolve(({ value }) => okTenant(value, { shard: 'shard-1' as string }))
    .cache({ ttlMs: 30_000 })
    .build();
}

describe('tenant resource pool hardening', () => {
  it('rejects invalid pool admission, timeout, and callback options fail-fast', () => {
    const tenancy = makeTenancy('pool-invalid-opts');
    const base = {
      key: (t: { readonly tenantId: string }) => t.tenantId,
      create: () => ({ id: 'r' }),
      dispose: () => undefined,
    };

    expect(() =>
      createTenantResourcePool(tenancy, {
        ...base,
        maxEntries: 4,
        maxLiveEntries: 2,
      } as never)
    ).toThrow(/maxLiveEntries/i);

    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        createTenantResourcePool(tenancy, { ...base, createTimeoutMs: bad } as never)
      ).toThrow(/createTimeoutMs/i);
      expect(() =>
        createTenantResourcePool(tenancy, { ...base, disposeTimeoutMs: bad } as never)
      ).toThrow(/disposeTimeoutMs/i);
      expect(() =>
        createTenantResourcePool(tenancy, { ...base, idleTtlMs: bad } as never)
      ).toThrow(/idleTtlMs/i);
    }

    expect(() =>
      createTenantResourcePool(tenancy, { ...base, onError: 'bad' } as never)
    ).toThrow(/onError/i);
    expect(() =>
      createTenantResourcePool(tenancy, { ...base, invalidateMatch: 'bad' } as never)
    ).toThrow(/invalidateMatch/i);
  });

  it('enforces hard maxLiveEntries cap under concurrent bursts with 503 TENANT_POOL_OVERLOADED', async () => {
    const tenancy = makeTenancy('pool-hard-cap');
    let live = 0;
    let peakLive = 0;
    let createCalls = 0;
    const hold = createDeferred();

    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 2,
      key: (t) => t.tenantId,
      create: (t) => {
        createCalls++;
        live++;
        peakLive = Math.max(peakLive, live);
        return { id: t.tenantId };
      },
      dispose: () => {
        live--;
      },
    });

    const tenants = Array.from({ length: 10 }, (_, i) =>
      createTestTenant({ tenantId: `t-${i}`, data: { shard: 'shard-1' } })
    );

    const pAll = Promise.allSettled(
      tenants.map((tenant) =>
        pool.use(tenant, async (res) => {
          await hold.promise;
          return res.id;
        })
      )
    );
    await new Promise((r) => setTimeout(r, 10));
    hold.resolve(undefined);
    const results = await pAll;

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(8);
    expect(createCalls).toBe(2);
    expect(peakLive).toBe(2);

    for (const r of rejected) {
      expect(isTenantError(r.reason)).toBe(true);
      if (isTenantError(r.reason)) {
        expect(r.reason.status).toBe(503);
        expect(r.reason.code).toBe('TENANT_POOL_OVERLOADED');
        expect(r.reason.retryable).toBe(true);
      }
    }

    await pool.close();

    const drainHold = createDeferred();
    const dPool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      key: (t) => t.tenantId,
      create: (t) => ({ id: t.tenantId }),
      dispose: async () => {
        await drainHold.promise;
      },
    });
    const da = createTestTenant({ tenantId: 'da', data: { shard: 'shard-1' } });
    const db = createTestTenant({ tenantId: 'db', data: { shard: 'shard-1' } });
    await dPool.use(da, (r) => r.id);
    dPool.invalidate('da');
    await expect(dPool.use(db, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_OVERLOADED',
    });
    drainHold.resolve(undefined);
    await dPool.close();
  });

  it('awaits idle LRU victim disposal before creating a new entry and handles concurrent close()', async () => {
    const tenancy = makeTenancy('pool-idle-drain');
    const events: string[] = [];
    const disposeGate = createDeferred();

    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      key: (t) => t.tenantId,
      create: (t) => {
        events.push(`create:${t.tenantId}`);
        return { id: t.tenantId };
      },
      dispose: async (_res, key) => {
        events.push(`dispose-start:${key}`);
        if (key === 'a') await disposeGate.promise;
        events.push(`dispose-end:${key}`);
      },
    });

    const a = createTestTenant({ tenantId: 'a', data: { shard: 'shard-1' } });
    const b = createTestTenant({ tenantId: 'b', data: { shard: 'shard-1' } });

    await pool.use(a, (r) => r.id);

    const bPromise = pool.use(b, (r) => r.id);
    await new Promise((r) => setTimeout(r, 5));

    expect(events).toEqual(['create:a', 'dispose-start:a']);
    disposeGate.resolve(undefined);

    expect(await bPromise).toBe('b');
    expect(events).toEqual(['create:a', 'dispose-start:a', 'dispose-end:a', 'create:b']);

    const closeGate = createDeferred();
    const cPool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      key: (t) => t.tenantId,
      create: (t) => ({ id: t.tenantId }),
      dispose: async (_res, key) => {
        if (key === 'a') await closeGate.promise;
      },
    });
    await cPool.use(a, (r) => r.id);
    const bWait = cPool.use(b, (r) => r.id);
    const closePromise = cPool.close();
    closeGate.resolve(undefined);
    await expect(bWait).rejects.toMatchObject({ code: 'TENANT_POOL_CLOSED' });
    await closePromise;
    await pool.close();
  });

  it('aborts hung initializers on close(), enforces create/dispose timeouts, reports onError, and disposes late resources', async () => {
    const tenancy = makeTenancy('pool-timeouts');
    const createGate = createDeferred<{ id: string }>();
    const disposeGate = createDeferred();
    const errors: { stage: string; key: string; error: unknown }[] = [];
    const disposedLate: string[] = [];
    let aSignal: AbortSignal | undefined;

    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 2,
      createTimeoutMs: 40,
      disposeTimeoutMs: 40,
      onError: (info: { stage: string; key: string; error: unknown }) => {
        errors.push(info);
      },
      key: (t) => t.tenantId,
      create: async (t, { signal }) => {
        if (t.tenantId === 'a') {
          aSignal = signal;
          return createGate.promise;
        }
        return { id: t.tenantId };
      },
      dispose: async (res, key) => {
        if (key === 'a') {
          disposedLate.push(res.id);
          return;
        }
        await disposeGate.promise;
      },
    });

    const a = createTestTenant({ tenantId: 'a', data: { shard: 'shard-1' } });
    const b = createTestTenant({ tenantId: 'b', data: { shard: 'shard-1' } });

    await pool.use(b, (r) => r.id);
    const aUse = pool.use(a, (r) => r.id);
    aUse.catch(() => undefined);
    await new Promise((r) => setTimeout(r, 5));

    const closePromise = pool.close();
    expect(aSignal?.aborted).toBe(true);
    await closePromise;

    await expect(aUse).rejects.toBeDefined();
    expect(errors.some((e) => e.stage === 'dispose' && e.key === 'b')).toBe(true);

    createGate.resolve({ id: 'late-a' });
    await new Promise((r) => setTimeout(r, 15));
    expect(disposedLate).toEqual(['late-a']);

    disposeGate.resolve(undefined);

    // Timed-out create() keeps its live slot occupied until the underlying driver settles
    const stuckCreate = createDeferred<{ id: string }>();
    const capPool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      createTimeoutMs: 25,
      key: (t) => t.tenantId,
      create: () => stuckCreate.promise,
      dispose: () => undefined,
    });
    const ta = createTestTenant({ tenantId: 'ta', data: { shard: 'shard-1' } });
    const tb = createTestTenant({ tenantId: 'tb', data: { shard: 'shard-1' } });
    await expect(capPool.use(ta, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_TIMEOUT',
    });
    await expect(capPool.use(tb, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_OVERLOADED',
    });
    stuckCreate.resolve({ id: 'late-ta' });
    await new Promise((r) => setTimeout(r, 10));
    await capPool.close();

    // Timed-out dispose() keeps its live slot occupied until the underlying driver settles
    const stuckDispose = createDeferred();
    const dispPool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      disposeTimeoutMs: 25,
      key: (t) => t.tenantId,
      create: (t) => ({ id: t.tenantId }),
      dispose: async () => {
        await stuckDispose.promise;
      },
    });
    await dispPool.use(ta, (r) => r.id);
    dispPool.invalidate('ta');
    await new Promise((r) => setTimeout(r, 40));
    await expect(dispPool.use(tb, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_OVERLOADED',
    });
    stuckDispose.resolve(undefined);
    await new Promise((r) => setTimeout(r, 10));
    await dispPool.close();
  });

  it('keeps a timed-out create counted against maxLiveEntries after the same key is replaced', async () => {
    const tenancy = makeTenancy('pool-timeout-create-replace-cap');
    const stuckCreate = createDeferred<{ id: string }>();
    let firstCreate = true;
    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 2,
      maxLiveEntries: 2,
      createTimeoutMs: 25,
      key: (t) => t.tenantId,
      create: (t) => {
        if (t.tenantId === 'ta' && firstCreate) {
          firstCreate = false;
          return stuckCreate.promise;
        }
        return { id: t.tenantId };
      },
      dispose: () => undefined,
    });
    const ta = createTestTenant({ tenantId: 'ta', data: { shard: 'shard-1' } });
    const tb = createTestTenant({ tenantId: 'tb', data: { shard: 'shard-1' } });

    await expect(pool.use(ta, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_TIMEOUT',
    });

    const holdA = createDeferred();
    const usingA = pool.use(ta, async (r) => {
      await holdA.promise;
      return r.id;
    });
    await new Promise((r) => setTimeout(r, 5));

    await expect(pool.use(tb, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_OVERLOADED',
    });

    holdA.resolve(undefined);
    expect(await usingA).toBe('ta');
    stuckCreate.resolve({ id: 'late-ta' });
    await new Promise((r) => setTimeout(r, 10));
    await pool.close();
  });

  it('keeps a timed-out dispose counted against maxLiveEntries after the same key is replaced', async () => {
    const tenancy = makeTenancy('pool-timeout-dispose-replace-cap');
    const stuckDispose = createDeferred();
    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 2,
      maxLiveEntries: 2,
      disposeTimeoutMs: 25,
      key: (t) => t.tenantId,
      create: (t) => ({ id: t.tenantId }),
      dispose: async (_res, key) => {
        if (key === 'ta') await stuckDispose.promise;
      },
    });
    const ta = createTestTenant({ tenantId: 'ta', data: { shard: 'shard-1' } });
    const tb = createTestTenant({ tenantId: 'tb', data: { shard: 'shard-1' } });

    await pool.use(ta, (r) => r.id);
    pool.invalidate('ta');
    await new Promise((r) => setTimeout(r, 40));

    const holdA = createDeferred();
    const usingA = pool.use(ta, async (r) => {
      await holdA.promise;
      return r.id;
    });
    await new Promise((r) => setTimeout(r, 5));

    await expect(pool.use(tb, (r) => r.id)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_OVERLOADED',
    });

    holdA.resolve(undefined);
    expect(await usingA).toBe('ta');
    stuckDispose.resolve(undefined);
    await new Promise((r) => setTimeout(r, 10));
    await pool.close();
  });

  it('evicts entries after idleTtlMs, cancels timer on re-acquire, and clears timers on close()', async () => {
    vi.useFakeTimers();
    try {
      const tenancy = makeTenancy('pool-idle-ttl');
      const disposed: string[] = [];

      const pool = createTenantResourcePool(tenancy, {
        maxEntries: 4,
        idleTtlMs: 50,
        key: (t) => t.tenantId,
        create: (t) => ({ id: t.tenantId }),
        dispose: (_res, key) => {
          disposed.push(key);
        },
      });

      const a = createTestTenant({ tenantId: 'a', data: { shard: 'shard-1' } });
      const b = createTestTenant({ tenantId: 'b', data: { shard: 'shard-1' } });

      await pool.use(a, (r) => r.id);
      await pool.use(b, (r) => r.id);

      await vi.advanceTimersByTimeAsync(30);
      await pool.use(b, (r) => r.id);

      await vi.advanceTimersByTimeAsync(25);
      expect(disposed).toEqual(['a']);

      await vi.advanceTimersByTimeAsync(30);
      expect(disposed).toEqual(['a', 'b']);

      await pool.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('auto-drains exclusively-owned pools on tenancy.invalidate(id) without thrashing shared shard pools and detaches on close()', async () => {
    const tenancy = makeTenancy('pool-invalidation-sync');
    const perTenantDisposed: string[] = [];
    const shardDisposed: string[] = [];

    const perTenantPool = createTenantResourcePool(tenancy, {
      maxEntries: 4,
      key: (t) => t.tenantId,
      create: (t) => ({ id: t.tenantId }),
      dispose: (_res, key) => {
        perTenantDisposed.push(key);
      },
    });

    const shardPool = createTenantResourcePool(tenancy, {
      maxEntries: 4,
      key: (t) => (t.data as { shard?: string }).shard ?? 'default',
      create: (t) => ({ id: (t.data as { shard?: string }).shard ?? 'default' }),
      dispose: (_res, key) => {
        shardDisposed.push(key);
      },
    });

    const a = createTestTenant({ tenantId: 'tenant-a', data: { shard: 'shard-1' } });
    const b = createTestTenant({ tenantId: 'tenant-b', data: { shard: 'shard-1' } });

    await perTenantPool.use(a, (r) => r.id);
    await perTenantPool.use(b, (r) => r.id);
    await shardPool.use(a, (r) => r.id);
    await shardPool.use(b, (r) => r.id);

    await tenancy.invalidate('tenant-a');
    await new Promise((r) => setTimeout(r, 10));

    expect(perTenantDisposed).toEqual(['tenant-a']);
    expect(shardDisposed).toEqual([]);

    tenancy.invalidateLocal('tenant-b');
    await new Promise((r) => setTimeout(r, 10));
    expect(perTenantDisposed).toEqual(['tenant-a', 'tenant-b']);
    expect(shardDisposed).toEqual([]);

    await tenancy.invalidate();
    await new Promise((r) => setTimeout(r, 10));
    expect(shardDisposed).toEqual(['shard-1']);

    await perTenantPool.close();
    await shardPool.close();
  });

  it('supports explicit invalidateMatch predicate on shared shard pools', async () => {
    const tenancy = makeTenancy('pool-invalidation-match');
    const shardDisposed: string[] = [];

    const shardPool = createTenantResourcePool(tenancy, {
      maxEntries: 4,
      key: (t) => `${t.tenantId}:shard-1`,
      invalidateMatch: (tenantId, poolKey) => poolKey.startsWith(`${tenantId}:`),
      create: (t) => ({ id: t.tenantId }),
      dispose: (_res, key) => {
        shardDisposed.push(key);
      },
    });

    const a = createTestTenant({ tenantId: 'tenant-a', data: { shard: 'shard-1' } });
    await shardPool.use(a, (r) => r.id);

    await tenancy.invalidate('tenant-a');
    await new Promise((r) => setTimeout(r, 10));
    expect(shardDisposed).toEqual(['tenant-a:shard-1']);
    await shardPool.close();
  });
});
