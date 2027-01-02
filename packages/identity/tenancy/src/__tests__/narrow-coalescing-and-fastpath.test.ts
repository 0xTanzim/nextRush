import { isThenable } from '@nextrush/http-codec/thenable';
import type { Context, Next } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { defineTenancy } from '../builder.js';
import { header } from '../selectors.js';
import { okTenant, type TenantEvent } from '../types.js';

function createDeferred<T = undefined>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCtx(params: Record<string, string>, signal?: AbortSignal): Context {
  return {
    method: 'GET',
    path: '/test',
    params,
    query: {},
    headers: { 'x-tenant-id': 'acme' },
    state: {},
    signal,
    get(name: string) {
      return name.toLowerCase() === 'x-tenant-id' ? 'acme' : undefined;
    },
  } as unknown as Context;
}

describe('narrow() coalescing, shared maxInFlight backpressure, and sync L1 fast path', () => {
  it('coalesces 20 concurrent cold misses, preserves siblings on partial abort, and aborts shared signal when all waiters cancel', async () => {
    let calls = 0;
    let lastSignal: AbortSignal | undefined;
    const gate = createDeferred();

    const erp = defineTenancy('narrow-coalesce')
      .from(header('x-tenant-id'))
      .scopes('company', 'branch')
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .resolveScope(async ({ tenant, kind, value, signal }) => {
        calls++;
        lastSignal = signal;
        await gate.promise;
        return [...tenant.path, { kind, id: value }];
      })
      .cache({ ttlMs: 30_000 })
      .limits({ timeoutMs: 2_000, maxInFlight: 5, coalesce: true })
      .build();

    const rootMw = erp.middleware();
    const narrowCompany = erp.narrow('company', 'companyId');
    const noop = (() => undefined) as unknown as Next;

    const ac0 = new AbortController();
    const tasks = Array.from({ length: 20 }, (_, i) => {
      const ctx = makeCtx({ companyId: 'c1' }, i === 0 ? ac0.signal : undefined);
      return Promise.resolve(rootMw(ctx, () => narrowCompany(ctx, noop) as Promise<void>));
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(1);

    ac0.abort(new Error('first caller left'));
    await expect(tasks[0]).rejects.toMatchObject({ status: 499, code: 'TENANT_REQUEST_ABORTED' });
    expect(lastSignal?.aborted).toBe(false);

    gate.resolve(undefined);
    const rest = await Promise.all(tasks.slice(1));
    expect(rest).toHaveLength(19);
    expect(calls).toBe(1);

    const cancelGate = createDeferred();
    let cancelSignal: AbortSignal | undefined;
    const erpCancel = defineTenancy('narrow-cancel-all')
      .from(header('x-tenant-id'))
      .scopes('company')
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .resolveScope(async ({ tenant, kind, value, signal }) => {
        cancelSignal = signal;
        await cancelGate.promise;
        return [...tenant.path, { kind, id: value }];
      })
      .cache({ ttlMs: 30_000 })
      .limits({ timeoutMs: 2_000, maxInFlight: 5, coalesce: true })
      .build();

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const ctx1 = makeCtx({ companyId: 'c9' }, ac1.signal);
    const ctx2 = makeCtx({ companyId: 'c9' }, ac2.signal);
    const p1 = Promise.resolve(erpCancel.middleware()(ctx1, () => erpCancel.narrow('company', 'companyId')(ctx1, noop) as Promise<void>));
    const p2 = Promise.resolve(erpCancel.middleware()(ctx2, () => erpCancel.narrow('company', 'companyId')(ctx2, noop) as Promise<void>));
    await new Promise((r) => setTimeout(r, 5));
    ac1.abort(new Error('bye 1'));
    ac2.abort(new Error('bye 2'));
    await expect(p1).rejects.toMatchObject({ status: 499 });
    await expect(p2).rejects.toMatchObject({ status: 499 });
    expect(cancelSignal?.aborted).toBe(true);
    cancelGate.resolve(undefined);
  });

  it('shares maxInFlight backpressure with cold narrow() and emits TENANT_RESOLVER_STALE_ABANDONED when hung', async () => {
    const events: TenantEvent[] = [];
    const gate = createDeferred();

    const erp = defineTenancy('narrow-max-inflight')
      .from(header('x-tenant-id'))
      .scopes('company')
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .resolveScope(async ({ tenant, kind, value }) => {
        await gate.promise;
        return [...tenant.path, { kind, id: value }];
      })
      .cache({ ttlMs: 30_000 })
      .limits({ timeoutMs: 40, maxInFlight: 1, coalesce: true })
      .onEvent((ev) => events.push(ev))
      .build();

    const rootMw = erp.middleware();
    const narrowCompany = erp.narrow('company', 'companyId');
    const noop = (() => undefined) as unknown as Next;

    const ctx1 = makeCtx({ companyId: 'c1' });
    const ctx2 = makeCtx({ companyId: 'c2' });
    const p1 = Promise.resolve(rootMw(ctx1, () => narrowCompany(ctx1, noop) as Promise<void>));
    await new Promise((r) => setTimeout(r, 5));

    await expect(Promise.resolve(rootMw(ctx2, () => narrowCompany(ctx2, noop) as Promise<void>))).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_RESOLVER_OVERLOADED',
    });

    await expect(p1).rejects.toMatchObject({
      status: 503,
      code: 'TENANT_RESOLVER_TIMEOUT',
    });

    expect(events.some((e) => e.code === 'TENANT_RESOLVER_STALE_ABANDONED')).toBe(true);
    gate.resolve(undefined);
  });

  it('completes synchronously without allocating a Promise on warm L1 scope hits with sync admit()', async () => {
    const erp = defineTenancy('narrow-sync-fastpath')
      .from(header('x-tenant-id'))
      .scopes('company')
      .resolve(({ value }) => okTenant(value, { active: true }))
      .resolveScope(({ tenant, kind, value }) => [...tenant.path, { kind, id: value }])
      .admit(() => true)
      .cache({ ttlMs: 30_000 })
      .build();

    const rootMw = erp.middleware();
    const narrowCompany = erp.narrow('company', 'companyId');
    const noop = (() => undefined) as unknown as Next;

    const warmCtx = makeCtx({ companyId: 'c1' });
    await rootMw(warmCtx, () => narrowCompany(warmCtx, noop) as Promise<void>);

    const hitCtx = makeCtx({ companyId: 'c1' });
    const rootOut = rootMw(hitCtx, (() => {
      const narrowOut = narrowCompany(hitCtx, noop);
      expect(isThenable(narrowOut)).toBe(false);
      expect(narrowOut).toBeUndefined();
      return narrowOut;
    }) as Next);
    expect(isThenable(rootOut)).toBe(false);
    expect(rootOut).toBeUndefined();
  });

  it('fences stale in-flight resolveScope() on tenancy.invalidate(tenantId)', async () => {
    const gate = createDeferred();
    let calls = 0;

    const erp = defineTenancy('narrow-fence')
      .from(header('x-tenant-id'))
      .scopes('company')
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .resolveScope(async ({ tenant, kind }) => {
        calls++;
        if (calls === 1) await gate.promise;
        return [...tenant.path, { kind, id: calls === 1 ? 'stale-id' : 'fresh-id' }];
      })
      .cache({ ttlMs: 30_000 })
      .limits({ timeoutMs: 2_000, maxInFlight: 4, coalesce: true })
      .build();

    const rootMw = erp.middleware();
    const narrowCompany = erp.narrow('company', 'companyId');
    const noop = (() => undefined) as unknown as Next;

    const ctx1 = makeCtx({ companyId: 'c1' });
    const p1 = Promise.resolve(rootMw(ctx1, () => narrowCompany(ctx1, noop) as Promise<void>));
    await new Promise((r) => setTimeout(r, 10));

    await erp.invalidate('acme');
    gate.resolve(undefined);
    await p1;

    const ctx2 = makeCtx({ companyId: 'c1' });
    await rootMw(ctx2, () => narrowCompany(ctx2, noop) as Promise<void>);
    expect(erp.require(ctx2).path[0]?.id).toBe('fresh-id');
  });
});
