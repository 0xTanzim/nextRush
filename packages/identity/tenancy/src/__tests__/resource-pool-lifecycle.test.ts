import { describe, expect, it } from 'vitest';
import { createTenantResourcePool, defineTenancy, header, okTenant } from '../index.js';
import { createTestTenant } from '../testing.js';
import { deferred, tick } from './_helpers.js';

function makeTenancy() {
  return defineTenancy('pool-test')
    .from(header())
    .resolve(({ value }) => okTenant(value, { shard: value }))
    .build();
}

describe('createTenantResourcePool()', () => {
  it('coalesces 20 concurrent cold callers into 1 create() call', async () => {
    const tenancy = makeTenancy();
    let creates = 0;
    const gate = deferred<{ id: number }>();

    const pool = createTenantResourcePool(tenancy, {
      key: (t) => t.tenantId,
      create: () => {
        creates += 1;
        return gate.promise;
      },
      dispose: () => undefined,
    });

    const tenant = createTestTenant({ tenantId: 'acme', data: { shard: 'acme' } });
    const calls = Array.from({ length: 20 }, () => pool.use(tenant, (r) => r.id));
    await tick(5);
    expect(creates).toBe(1);

    gate.resolve({ id: 7 });
    const results = await Promise.all(calls);
    expect(results).toEqual(Array.from({ length: 20 }, () => 7));
  });

  it('delays dispose() on LRU eviction until active lease finishes', async () => {
    const tenancy = makeTenancy();
    const disposed: string[] = [];
    const leaseGate = deferred<undefined>();

    const pool = createTenantResourcePool(tenancy, {
      maxEntries: 1,
      maxLiveEntries: 2,
      key: (t) => t.tenantId,
      create: (t) => ({ name: t.tenantId }),
      dispose: (_r, key) => {
        disposed.push(key);
      },
    });

    const t1 = createTestTenant({ tenantId: 't1', data: { shard: 's1' } });
    const t2 = createTestTenant({ tenantId: 't2', data: { shard: 's2' } });

    const holding = pool.use(t1, async (r) => {
      await leaseGate.promise;
      return r.name;
    });
    await tick(5);

    const second = await pool.use(t2, (r) => r.name);
    expect(second).toBe('t2');
    expect(disposed).toEqual(['t2']);

    leaseGate.resolve(undefined);
    expect(await holding).toBe('t1');
    expect(disposed).toEqual(['t2']);
    await pool.close();
    expect(disposed).toEqual(['t2', 't1']);
  });

  it('never caches failed create() and allows subsequent retry', async () => {
    const tenancy = makeTenancy();
    let attempts = 0;

    const pool = createTenantResourcePool(tenancy, {
      key: (t) => t.tenantId,
      create: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('boom');
        return { ok: true };
      },
      dispose: () => undefined,
    });

    const t = createTestTenant({ tenantId: 'flaky', data: { shard: 's1' } });
    await expect(pool.use(t, (r) => r.ok)).rejects.toThrow('boom');
    expect(await pool.use(t, (r) => r.ok)).toBe(true);
    expect(attempts).toBe(2);
  });

  it('isolates composite key rotation, supports invalidate(), and drains safely on close()', async () => {
    const tenancy = makeTenancy();
    const disposed: string[] = [];
    const leaseGate = deferred<undefined>();

    const pool = createTenantResourcePool(tenancy, {
      key: (t) => `${t.region ?? 'global'}:${t.data.shard}:${t.version ?? 0}`,
      create: (t) => ({ tag: `${t.region}:${t.version}` }),
      dispose: (_r, key) => {
        disposed.push(key);
      },
    });

    const v1 = createTestTenant({
      tenantId: 'acme',
      data: { shard: 's1' },
      region: 'eu',
      version: 1,
    });
    const v2 = createTestTenant({
      tenantId: 'acme',
      data: { shard: 's1' },
      region: 'eu',
      version: 2,
    });

    const active = pool.use(v1, async (r) => {
      await leaseGate.promise;
      return r.tag;
    });
    await tick(5);

    expect(await pool.use(v2, (r) => r.tag)).toBe('eu:2');

    pool.invalidate('eu:s1:1');
    expect(disposed).toEqual([]);

    const closing = pool.close();
    await expect(pool.use(v2, (r) => r.tag)).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_POOL_CLOSED',
    });

    leaseGate.resolve(undefined);
    expect(await active).toBe('eu:1');
    await closing;
    expect(disposed.sort()).toEqual(['eu:s1:1', 'eu:s1:2']);
  });
});
