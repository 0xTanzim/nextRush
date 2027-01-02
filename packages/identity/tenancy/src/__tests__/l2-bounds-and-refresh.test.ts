import { describe, expect, it, vi } from 'vitest';
import { defineTenancy } from '../builder.js';
import { header, subdomain } from '../selectors.js';
import { createMemoryTenantStore } from '../testing.js';
import { okTenant, tenantNotFound, type TenantStore } from '../types.js';

function createDeferred<T = undefined>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('L2 cache bounds, minVersion write-back, invalidateLookup, and finite clock', () => {
  it('refreshes L2 on load({ minVersion }) for sibling pods and respects the invalidation write fence', async () => {
    const sharedStore = createMemoryTenantStore({ namespace: 'l2-minver' });
    let originVersion = 3;
    let podBOriginCalls = 0;

    const podA = defineTenancy('pod-a')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { name: value }, { version: originVersion }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(sharedStore)
      .build();

    const podB = defineTenancy('pod-b')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => {
        podBOriginCalls++;
        return okTenant(value, { name: value }, { version: originVersion });
      })
      .cache({ ttlMs: 30_000 })
      .cacheStore(sharedStore)
      .build();

    const initial = await podA.load('acme');
    expect(initial.version).toBe(3);

    originVersion = 4;
    const refreshed = await podA.load('acme', { minVersion: 4 });
    expect(refreshed.version).toBe(4);

    const fromPodB = await podB.load('acme');
    expect(fromPodB.version).toBe(4);
    expect(podBOriginCalls).toBe(0);

    const setStarted = createDeferred();
    const setGate = createDeferred();
    const log: string[] = [];
    const racingStore: TenantStore = {
      namespace: 'l2-race',
      get: (k) => sharedStore.get(k),
      async set(k, v, opts) {
        if (v.includes('"version":5')) {
          log.push('set-v5-start');
          setStarted.resolve(undefined);
          await setGate.promise;
          log.push('set-v5-end');
        }
        return sharedStore.set(k, v, opts);
      },
      async invalidate(opts) {
        log.push('invalidate');
        return sharedStore.invalidate(opts);
      },
    };

    const podC = defineTenancy('pod-c')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { name: value }, { version: originVersion }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(racingStore)
      .build();

    originVersion = 5;
    const reloadPromise = podC.load('acme', { minVersion: 5 });
    await setStarted.promise;

    const invPromise = Promise.resolve(podC.invalidate('acme'));
    await new Promise((r) => setTimeout(r, 5));
    expect(log).toEqual(['set-v5-start']);
    setGate.resolve(undefined);
    await Promise.all([reloadPromise, invPromise]);

    expect(log.indexOf('set-v5-end')).toBeLessThan(log.indexOf('invalidate'));
  });

  it('bounds hung L2 get()/set() with limits.timeoutMs and honors caller AbortSignal', async () => {
    const hungGetStore: TenantStore = {
      namespace: 'l2-hung-get',
      get: () => new Promise<string | undefined>(() => undefined),
      set: async () => undefined,
      invalidate: async () => undefined,
    };

    const hungSetStore: TenantStore = {
      namespace: 'l2-hung-set',
      get: async () => undefined,
      set: () => new Promise<void>(() => undefined),
      invalidate: async () => undefined,
    };

    const bypassApp = defineTenancy('l2-bypass')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(hungGetStore, { onStoreError: 'bypass-to-resolve' })
      .limits({ timeoutMs: 40 })
      .build();

    const hungSetApp = defineTenancy('l2-hung-set-app')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(hungSetStore, { onStoreError: 'bypass-to-resolve' })
      .limits({ timeoutMs: 40 })
      .build();

    const failClosedApp = defineTenancy('l2-fail')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(hungGetStore, { onStoreError: 'fail-closed' })
      .limits({ timeoutMs: 40 })
      .build();

    const t0 = Date.now();
    const bypassed = await bypassApp.load('acme');
    expect(bypassed.tenantId).toBe('acme');
    expect(Date.now() - t0).toBeLessThan(400);

    await expect(failClosedApp.load('acme')).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_CACHE_FAILED',
    });

    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error('client gone')), 10);
    await expect(bypassApp.load('beta', { signal: ac.signal })).rejects.toMatchObject({
      status: 499,
      code: 'TENANT_REQUEST_ABORTED',
    });

    const reload = hungSetApp.load('gamma');
    reload.catch(() => undefined);
    const invStart = Date.now();
    await hungSetApp.invalidate('gamma');
    await reload.catch(() => undefined);
    expect(Date.now() - invStart).toBeLessThan(400);
  });

  it('rejects oversized L2 payloads before JSON.parse() runs', async () => {
    const bigPayload = JSON.stringify({
      v: 1,
      tenantId: 'acme',
      path: [],
      rawData: { pad: 'x'.repeat(2_000) },
    });
    const parseSpy = vi.spyOn(JSON, 'parse');
    const store: TenantStore = {
      namespace: 'l2-big',
      get: async () => bigPayload,
      set: async () => undefined,
      invalidate: async () => undefined,
    };

    const failClosed = defineTenancy('l2-big-fail')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(store, { maxRecordBytes: 1_024, onStoreError: 'fail-closed' } as never)
      .build();

    try {
      parseSpy.mockClear();
      await expect(failClosed.load('acme')).rejects.toMatchObject({
        status: 503,
        code: 'TENANT_CACHE_FAILED',
      });
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
  });

  it('clears one negative-cached lookup via invalidateLookup(ref) without wiping unrelated negatives', async () => {
    const provisioned = new Set<string>();
    const resolveCalls: string[] = [];

    const tenancy = defineTenancy('l2-inv-lookup')
      .from(subdomain({ rootDomain: 'example.com' }))
      .resolve(({ value }) => {
        resolveCalls.push(value);
        return provisioned.has(value) ? okTenant(value, { active: true }) : tenantNotFound();
      })
      .cache({ ttlMs: 30_000, negativeTtlMs: 30_000 })
      .build();

    await expect(tenancy.resolve({ source: 'subdomain', value: 'shop-new' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(tenancy.resolve({ source: 'subdomain', value: 'unknown-1' })).rejects.toMatchObject({
      status: 404,
    });

    provisioned.add('shop-new');
    await tenancy.invalidateLookup({
      source: 'subdomain',
      value: 'shop-new',
    });

    const found = await tenancy.resolve({ source: 'subdomain', value: 'shop-new' });
    expect(found.tenantId).toBe('shop-new');

    resolveCalls.length = 0;
    await expect(tenancy.resolve({ source: 'subdomain', value: 'unknown-1' })).rejects.toMatchObject({
      status: 404,
    });
    expect(resolveCalls).toEqual([]);

    const positiveStore = createMemoryTenantStore({ namespace: 'l2-pos-inv-lookup' });
    let posVersion = 1;
    const posTenancy = defineTenancy('l2-pos-inv')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { name: value }, { version: posVersion }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(positiveStore)
      .build();

    expect((await posTenancy.resolve({ source: 'header', value: 'acme' })).version).toBe(1);
    posVersion = 2;
    await posTenancy.invalidateLookup({ source: 'header', value: 'acme' });
    expect(positiveStore.size).toBe(0);
    expect((await posTenancy.resolve({ source: 'header', value: 'acme' })).version).toBe(2);
  });

  it('fails closed when cache.clock() returns NaN or Infinity', async () => {
    let calls = 0;
    for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY]) {
      calls = 0;
      const tenancy = defineTenancy(`bad-clock-${String(badNow)}`)
        .from(header('x-tenant-id'))
        .resolve(({ value }) => {
          calls++;
          return okTenant(value, { call: calls });
        })
        .cache({ ttlMs: 30_000, clock: () => badNow })
        .build();

      const first = await tenancy.load('acme');
      const second = await tenancy.load('acme');
      expect((first.data as { call: number }).call).toBe(1);
      expect((second.data as { call: number }).call).toBe(2);
    }
  });
});
