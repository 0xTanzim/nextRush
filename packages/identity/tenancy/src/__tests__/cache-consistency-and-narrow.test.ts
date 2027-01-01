import {
  ALLOW_CROSS_TENANT_AMBIENT_KEY,
  AUTH_CONTEXT_KEY,
  AUTH_REBIND_HOOK_KEY,
} from '@nextrush/stage-meta';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { defineTenancy, header, okTenant, tenantNotFound } from '../index.js';
import { createMemoryTenantStore } from '../testing.js';
import { failure, fakeReq, headerReq, run } from './_helpers.js';

const TransformingSchema = z.object({
  seats: z.string().transform((s) => Number(s)),
});

describe('cache consistency contract and two-stage narrow()', () => {
  it('stores raw pre-schema JSON envelopes in L2 so transforming schemas work across pods', async () => {
    const sharedStore = createMemoryTenantStore({ namespace: 'erp-v1' });
    let podAResolves = 0;
    let podBResolves = 0;

    const podA = defineTenancy('pod-a')
      .from(header('x-tenant-id'))
      .schema(TransformingSchema)
      .resolve(({ value }) => {
        podAResolves += 1;
        return okTenant(value, { seats: '25' }, { version: 2 });
      })
      .cache({ ttlMs: 30_000 })
      .cacheStore(sharedStore)
      .build();

    const podB = defineTenancy('pod-b')
      .from(header('x-tenant-id'))
      .schema(TransformingSchema)
      .resolve(({ value }) => {
        podBResolves += 1;
        return okTenant(value, { seats: '99' }, { version: 2 });
      })
      .cache({ ttlMs: 30_000 })
      .cacheStore(sharedStore)
      .build();

    const tA = await podA.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    const tB = await podB.resolve({ source: 'header:x-tenant-id', value: 'acme' });

    expect(tA.data.seats).toBe(25);
    expect(tB.data.seats).toBe(25);
    expect(podAResolves).toBe(1);
    expect(podBResolves).toBe(0);
  });

  it('preserves negative LRU entries on targeted invalidate(id) and invokes onInvalidate / invalidateLocal', async () => {
    const invalidated: (string | undefined)[] = [];
    let resolves = 0;

    const podA = defineTenancy('inv-a')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => {
        resolves += 1;
        if (value.startsWith('missing-')) return tenantNotFound();
        return okTenant(value, { ok: true });
      })
      .cache({
        ttlMs: 30_000,
        negativeTtlMs: 30_000,
        maxEntries: 1_000,
        onInvalidate: (id) => {
          invalidated.push(id);
        },
      })
      .build();

    await podA.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    for (let i = 0; i < 50; i++) {
      await failure(() => podA.resolve({ source: 'header:x-tenant-id', value: `missing-${i}` }));
    }
    const beforeInvalidate = resolves;

    await podA.invalidate('acme');
    expect(invalidated).toEqual(['acme']);

    await failure(() => podA.resolve({ source: 'header:x-tenant-id', value: 'missing-0' }));
    expect(resolves).toBe(beforeInvalidate);

    await podA.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(resolves).toBe(beforeInvalidate + 1);

    podA.invalidateLocal('acme');
    expect(invalidated).toEqual(['acme']);
  });

  it('supports onStoreError bypass-to-resolve vs fail-closed while invalidate always throws 503', async () => {
    const storeBypass = createMemoryTenantStore({ namespace: 'err-b' });
    storeBypass.setError(new Error('redis down'));
    let resolves = 0;

    const bypass = defineTenancy('bypass')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => {
        resolves += 1;
        return okTenant(value, { ok: true });
      })
      .cacheStore(storeBypass, { onStoreError: 'bypass-to-resolve' })
      .build();

    const t = await bypass.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(t.tenantId).toBe('acme');
    expect(resolves).toBe(1);
    await expect(bypass.invalidate('acme')).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_CACHE_FAILED',
    });

    const storeFail = createMemoryTenantStore({ namespace: 'err-f' });
    storeFail.setError(new Error('redis down'));
    const failClosed = defineTenancy('fail-closed')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .cacheStore(storeFail, { onStoreError: 'fail-closed' })
      .build();

    await expect(
      failClosed.resolve({ source: 'header:x-tenant-id', value: 'acme' })
    ).rejects.toMatchObject({ status: 503, code: 'TENANT_CACHE_FAILED' });
  });

  it('supports bypassCache route option and minVersion stale rejection (503 TENANT_STALE)', async () => {
    let version = 1;
    const tenancy = defineTenancy('ver')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { version }, { version }))
      .cache({ ttlMs: 30_000 })
      .build();

    const req1 = headerReq('acme');
    await run(tenancy.middleware(), req1);
    expect(tenancy.require(req1).version).toBe(1);

    version = 2;
    const req2 = headerReq('acme');
    await run(tenancy.middleware({ bypassCache: true }), req2);
    expect(tenancy.require(req2).version).toBe(2);

    const stale = await failure(() => tenancy.load('acme', { minVersion: 5 }));
    expect(stale).toMatchObject({ status: 503, code: 'TENANT_STALE' });
  });

  it('narrows tenant path monotonically sharing exact root tenant.data ref and invokes auth rebind hook', async () => {
    let scopeResolves = 0;
    const erp = defineTenancy('erp')
      .from(header('x-tenant-id'))
      .scopes('company', 'branch')
      .resolve(({ value }) => okTenant(value, { name: 'Holding' }, { version: 1 }))
      .resolveScope(({ tenant, kind, value }) => {
        scopeResolves += 1;
        return [...tenant.path, { kind, id: value }];
      })
      .cache({ ttlMs: 30_000 })
      .build();

    const req = headerReq('acme', { params: { companyId: 'comp-1', branchId: 'london' } });
    await run(erp.middleware(), req);
    const root = erp.require(req);

    const reboundPaths: unknown[] = [];
    Object.defineProperty(req.state, AUTH_CONTEXT_KEY, {
      value: {
        status: 'authenticated',
        scope: { tenantId: 'acme', path: [] },
        grants: [{ tenantId: 'acme', path: [], roles: ['ADMIN'], permissions: [] }],
      },
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(req.state, AUTH_REBIND_HOOK_KEY, {
      value: (next: unknown) => {
        reboundPaths.push(next);
      },
      enumerable: false,
      configurable: true,
    });

    await run(erp.narrow('company', 'companyId'), req);
    await run(erp.narrow('branch', 'branchId'), req);
    const narrowed = erp.require(req);

    expect(narrowed.data).toBe(root.data);
    expect(narrowed.path).toEqual([
      { kind: 'company', id: 'comp-1' },
      { kind: 'branch', id: 'london' },
    ]);
    expect(reboundPaths).toHaveLength(2);
    expect(scopeResolves).toBe(2);

    const req2 = headerReq('acme', { params: { companyId: 'comp-1', branchId: 'london' } });
    await run(erp.middleware(), req2);
    await run(erp.narrow('company', 'companyId'), req2);
    await run(erp.narrow('branch', 'branchId'), req2);
    expect(scopeResolves).toBe(2);
  });

  it('fails closed when narrow() is unmounted, non-extending, exceeds depth 16, or runs after auth without rebind hook', async () => {
    const erp = defineTenancy('erp-fail')
      .from(header('x-tenant-id'))
      .scopes('company', 'branch')
      .resolve(({ value }) => okTenant(value, { name: 'Holding' }))
      .resolveScope(({ tenant, kind, value }) => {
        if (value === 'shrink') return [];
        if (value === 'deep') {
          return Array.from({ length: 17 }, (_, i) => ({ kind: 'company' as const, id: `c${i}` }));
        }
        return [...tenant.path, { kind, id: value }];
      })
      .build();

    const unmounted = fakeReq({ params: { companyId: 'c1' } });
    await expect(run(erp.narrow('company', 'companyId'), unmounted)).rejects.toMatchObject({
      status: 500,
      code: 'TENANT_NOT_MOUNTED',
    });

    const shrinkReq = headerReq('acme', { params: { companyId: 'shrink' } });
    await run(erp.middleware(), shrinkReq);
    await expect(run(erp.narrow('company', 'companyId'), shrinkReq)).rejects.toMatchObject({
      status: 500,
      code: 'TENANT_INVALID_RECORD',
    });

    const deepReq = headerReq('acme', { params: { companyId: 'deep' } });
    await run(erp.middleware(), deepReq);
    await expect(run(erp.narrow('company', 'companyId'), deepReq)).rejects.toMatchObject({
      status: 500,
      code: 'TENANT_INVALID_RECORD',
    });

    const noHookReq = headerReq('acme', { params: { companyId: 'c1' } });
    await run(erp.middleware(), noHookReq);
    Object.defineProperty(noHookReq.state, AUTH_CONTEXT_KEY, {
      value: { status: 'authenticated', scope: { tenantId: 'acme', path: [] } },
      enumerable: false,
      configurable: true,
    });
    await expect(run(erp.narrow('company', 'companyId'), noHookReq)).rejects.toMatchObject({
      status: 500,
      code: 'TENANT_STATE_CONFLICT',
    });

    const crossReq = headerReq('acme', { params: { companyId: 'c1' } });
    await run(erp.middleware(), crossReq);
    Object.defineProperty(crossReq.state, AUTH_CONTEXT_KEY, {
      value: { status: 'authenticated', roles: ['PLATFORM_ADMIN'] },
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(crossReq.state, ALLOW_CROSS_TENANT_AMBIENT_KEY, {
      value: true,
      enumerable: false,
      configurable: true,
    });
    await expect(run(erp.narrow('company', 'companyId'), crossReq)).resolves.toBe(1);
    expect(erp.require(crossReq).path).toEqual([{ kind: 'company', id: 'c1' }]);
  });

  it('isolates cache keys by selector source and escapes colons in store namespaces', async () => {
    const store = createMemoryTenantStore({ namespace: 'billing:v1' });
    let count = 0;
    const tenancy = defineTenancy('ns-test')
      .from(header('x-tenant-id'), header('x-org-id'))
      .resolve(({ source, value }) => {
        count += 1;
        return okTenant(`${source}-${value}`, { source });
      })
      .cache({ ttlMs: 30_000 })
      .cacheStore(store)
      .build();

    const a = await tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    const b = await tenancy.resolve({ source: 'header:x-org-id', value: 'acme' });
    expect(a.tenantId).not.toBe(b.tenantId);
    expect(count).toBe(2);
    const keys = [...store.snapshot().keys()];
    expect(keys.every((k) => k.startsWith('billing%3Av1:'))).toBe(true);
  });

  it('evicts expired L1 entries using an injected clock', async () => {
    let now = 1_000;
    let calls = 0;
    const tenancy = defineTenancy('clock-test')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => {
        calls += 1;
        return okTenant(value, { calls });
      })
      .cache({ ttlMs: 500, clock: () => now })
      .build();

    const first = await tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    now = 1_499;
    const hit = await tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(hit.data.calls).toBe(first.data.calls);

    now = 1_500;
    const miss = await tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(miss.data.calls).toBe(2);
  });

  it('fences delayed L2 writes before invalidate() resolves so siblings never observe stale data', async () => {
    let version = 1;
    let releaseFirstSet: (() => void) | undefined;
    let firstSetStarted: (() => void) | undefined;
    const setStartedPromise = new Promise<void>((r) => {
      firstSetStarted = r;
    });
    const setGate = new Promise<void>((r) => {
      releaseFirstSet = r;
    });
    let delayedOnce = true;
    let lastSetKey: string | undefined;

    const baseStore = createMemoryTenantStore({ namespace: 'race-v1' });
    const racyStore = {
      ...baseStore,
      async set(key: string, value: string, opts: { readonly ttlMs: number; readonly tenantId: string }) {
        lastSetKey = key;
        if (delayedOnce) {
          delayedOnce = false;
          firstSetStarted?.();
          await setGate;
        }
        await baseStore.set(key, value, opts);
      },
    };

    const sibling: { invalidate?: (id: string | undefined) => void } = {};
    const podA = defineTenancy('race-a')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { version }, { version }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(racyStore, {
        onInvalidate: (id) => {
          sibling.invalidate?.(id);
        },
      })
      .build();

    const podB = defineTenancy('race-b')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { version }, { version }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(baseStore)
      .build();
    sibling.invalidate = (id) => {
      podB.invalidateLocal(id);
    };

    const firstLookup = podA.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    await setStartedPromise;

    version = 2;
    const invalidation = podA.invalidate('acme');
    let invalidateSettled = false;
    const trackedInvalidation = Promise.resolve(invalidation).then(() => {
      invalidateSettled = true;
    });

    await new Promise((r) => setTimeout(r, 10));
    const settledBeforeRelease = invalidateSettled;
    releaseFirstSet?.();
    await trackedInvalidation;

    // Immediately after invalidate() resolves, the delayed v1 write must already be fenced and evicted:
    expect(settledBeforeRelease).toBe(false);
    expect(lastSetKey).toBeDefined();
    const l2AfterInvalidate = await baseStore.get(lastSetKey!);
    expect(l2AfterInvalidate).toBeUndefined();

    const podBImmediate = await podB.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(podBImmediate.version).toBe(2);

    const waiterResult = await firstLookup;
    expect(waiterResult.version).toBe(2);

    const podBRepeat = await podB.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(podBRepeat.version).toBe(2);
  });

  it('fences global invalidate() writes and ignores fail-closed set() rejections during invalidation', async () => {
    let version = 1;
    let releaseFirstSet: (() => void) | undefined;
    let firstSetStarted: (() => void) | undefined;
    const setStartedPromise = new Promise<void>((r) => {
      firstSetStarted = r;
    });
    const setGate = new Promise<void>((r) => {
      releaseFirstSet = r;
    });
    let failOnce = true;

    const baseStore = createMemoryTenantStore({ namespace: 'race-global-v1' });
    const failingRacyStore = {
      ...baseStore,
      async set(key: string, value: string, opts: { readonly ttlMs: number; readonly tenantId: string }) {
        if (failOnce) {
          failOnce = false;
          firstSetStarted?.();
          await setGate;
          throw new Error('simulated L2 write failure');
        }
        await baseStore.set(key, value, opts);
      },
    };

    const tenancy = defineTenancy('race-global')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { version }, { version }))
      .cache({ ttlMs: 30_000 })
      .cacheStore(failingRacyStore, { onStoreError: 'fail-closed' })
      .build();

    const firstLookup = tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    await setStartedPromise;

    version = 2;
    const inv = Promise.resolve(tenancy.invalidate());
    let settled = false;
    const trackedInv = inv.then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    const settledBeforeRelease = settled;
    releaseFirstSet?.();

    await expect(trackedInv).resolves.toBeUndefined();
    expect(settledBeforeRelease).toBe(false);
    await expect(firstLookup).rejects.toMatchObject({ code: 'TENANT_CACHE_FAILED', status: 503 });
  });
});
