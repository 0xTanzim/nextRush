import type { Context, Next } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { defineTenancy, header, okTenant, tenantDenied, type TenantEvent } from '../index.js';
import { deferred, failure, headerReq, tick } from './_helpers.js';

describe('sync L1 fast path and ref-counted coalesced cancellation', () => {
  it('returns undefined synchronously (zero Promise) on L1 cache hit with sync admit', async () => {
    const events: TenantEvent[] = [];
    const tenancy = defineTenancy('sync-fast')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { plan: value === 'free' ? ('free' as const) : ('pro' as const) }))
      .admit((tenant) => (tenant.data.plan === 'pro' ? true : tenantDenied('PLAN_DENIED', 403)))
      .cache({ ttlMs: 30_000 })
      .onEvent((event) => events.push(event))
      .build();

    const mw = tenancy.middleware();
    let calls = 0;
    const next = (() => {
      calls += 1;
    }) as unknown as Next;

    const first = mw(headerReq('acme') as unknown as Context, next);
    await first;
    expect(calls).toBe(1);

    const secondReq = headerReq('acme');
    const second = mw(secondReq as unknown as Context, next);
    expect(second).toBeUndefined();
    expect(calls).toBe(2);
    expect(tenancy.require(secondReq).tenantId).toBe('acme');

    const hitEvent = events.at(-1);
    expect(hitEvent?.type).toBe('resolved');
    expect(hitEvent?.cacheTier).toBe('l1');
    expect(typeof hitEvent?.durationMs).toBe('number');
  });

  it('aborts shared upstream AbortController only when the last coalesced waiter aborts', async () => {
    const pending = deferred<ReturnType<typeof okTenant<{ plan: string }>>>();
    let resolveCalls = 0;
    let upstreamAborted = false;

    const tenancy = defineTenancy('refcount')
      .from(header('x-tenant-id'))
      .resolve(({ signal }) => {
        resolveCalls += 1;
        signal.addEventListener('abort', () => {
          upstreamAborted = true;
        });
        return pending.promise;
      })
      .limits({ timeoutMs: 2_000, coalesce: true })
      .build();

    const ac1 = new AbortController();
    const ac2 = new AbortController();

    const p1 = tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' }, ac1.signal);
    const p2 = tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' }, ac2.signal);
    await tick(5);
    expect(resolveCalls).toBe(1);

    ac1.abort(new Error('client-1-left'));
    const err1 = await failure(() => p1);
    expect(err1).toMatchObject({ status: 499, code: 'TENANT_REQUEST_ABORTED' });
    expect(upstreamAborted).toBe(false);

    ac2.abort(new Error('client-2-left'));
    const err2 = await failure(() => p2);
    expect(err2).toMatchObject({ status: 499, code: 'TENANT_REQUEST_ABORTED' });
    expect(upstreamAborted).toBe(true);
  });

  it('keeps maxInFlight slot pinned for hung resolver and emits TENANT_RESOLVER_STALE_ABANDONED', async () => {
    const events: TenantEvent[] = [];
    const hung = deferred<ReturnType<typeof okTenant<{ ok: boolean }>>>();

    const tenancy = defineTenancy('hung')
      .from(header('x-tenant-id'))
      .resolve(() => hung.promise)
      .limits({ timeoutMs: 25, maxInFlight: 1, coalesce: true })
      .onEvent((event) => events.push(event))
      .build();

    const timedOut = await failure(() =>
      tenancy.resolve({ source: 'header:x-tenant-id', value: 't1' })
    );
    expect(timedOut).toMatchObject({ status: 503, code: 'TENANT_RESOLVER_TIMEOUT' });

    const overloaded = await failure(() =>
      tenancy.resolve({ source: 'header:x-tenant-id', value: 't2' })
    );
    expect(overloaded).toMatchObject({ status: 503, code: 'TENANT_RESOLVER_OVERLOADED' });
    expect(events.some((e) => e.code === 'TENANT_RESOLVER_STALE_ABANDONED')).toBe(true);

    hung.resolve(okTenant('t1', { ok: true }));
    await tick(10);

    const recovered = await tenancy.resolve({ source: 'header:x-tenant-id', value: 't1' });
    expect(recovered.tenantId).toBe('t1');
  });

  it('does not coalesce concurrent lookups when coalesce is false', async () => {
    const d1 = deferred<ReturnType<typeof okTenant<{ n: number }>>>();
    const d2 = deferred<ReturnType<typeof okTenant<{ n: number }>>>();
    let count = 0;

    const tenancy = defineTenancy('no-coalesce')
      .from(header('x-tenant-id'))
      .resolve(() => {
        count += 1;
        return count === 1 ? d1.promise : d2.promise;
      })
      .limits({ coalesce: false })
      .build();

    const p1 = tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    const p2 = tenancy.resolve({ source: 'header:x-tenant-id', value: 'acme' });
    expect(count).toBe(2);

    d1.resolve(okTenant('acme', { n: 1 }));
    d2.resolve(okTenant('acme', { n: 2 }));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.data.n).toBe(1);
    expect(r2.data.n).toBe(2);
  });
});
