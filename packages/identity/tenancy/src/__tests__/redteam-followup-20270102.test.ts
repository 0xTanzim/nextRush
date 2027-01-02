import { describe, expect, it } from 'vitest';
import { createTenantResourcePool, defineTenancy, header, okTenant } from '../index.js';
import { createTestTenant } from '../testing.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('independent follow-up: pool initialization cancellation', () => {
  const tenancy = defineTenancy('followup-pool')
    .from(header())
    .resolve(({ value }) => okTenant(value, {}))
    .build();

  it('disposes a resource if create() ignores abort and resolves after every waiter cancels', async () => {
    const createStarted = deferred<boolean>();
    const finishCreate = deferred<{ id: string }>();
    let disposeCalls = 0;
    const pool = createTenantResourcePool(tenancy, {
      key: (tenant) => tenant.tenantId,
      create: () => {
        createStarted.resolve(true);
        return finishCreate.promise;
      },
      dispose: () => { disposeCalls++; },
    });
    const tenant = createTestTenant({ tenantId: 'late-resource', data: {} });
    const controller = new AbortController();

    const usePromise = pool.use(tenant, (resource) => resource.id, { signal: controller.signal });
    await createStarted.promise;
    controller.abort(new Error('caller left'));
    await expect(usePromise).rejects.toThrow('caller left');

    finishCreate.resolve({ id: 'late-resource' });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(disposeCalls).toBe(1);
    await pool.close();
  });

  it('close() waits for an initializer after every waiter cancels', async () => {
    const createStarted = deferred<boolean>();
    const finishCreate = deferred<{ id: string }>();
    let disposeCalls = 0;
    const pool = createTenantResourcePool(tenancy, {
      key: (tenant) => tenant.tenantId,
      create: () => {
        createStarted.resolve(true);
        return finishCreate.promise;
      },
      dispose: () => { disposeCalls++; },
    });
    const tenant = createTestTenant({ tenantId: 'close-late-resource', data: {} });
    const controller = new AbortController();

    const usePromise = pool.use(tenant, (resource) => resource.id, { signal: controller.signal });
    await createStarted.promise;
    controller.abort(new Error('caller left'));
    await expect(usePromise).rejects.toThrow('caller left');

    let closeFinished = false;
    const closing = pool.close().then(() => { closeFinished = true; });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(closeFinished).toBe(false);

    finishCreate.resolve({ id: 'close-late-resource' });
    await closing;
    expect(disposeCalls).toBe(1);
  });
});
