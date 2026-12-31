import { AsyncLocalStorage } from 'node:async_hooks';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSchedule, type ScheduleRun, type ScheduleTenant, type TenantBinding } from '../index.js';
import { createOccurrence } from '../occurrence.js';
import { TENANT_KEY } from '../tenant.js';
import { ms, noop, rejection, thrown } from './helpers.js';

const T0 = ms('2026-01-01T00:00:00Z');
const message = (job: string, tenantId?: string) =>
  createOccurrence({ job, scheduledAt: T0, slot: `@${T0}`, tz: 'UTC', tenantId });

function harness(resolve: TenantBinding['resolve'], handler: (run: ScheduleRun) => unknown) {
  return createSchedule({ tenants: { resolve } }).cron('t', 'external', handler, { scope: 'tenant' });
}

describe('tenant admission', () => {
  it('requires a binding and a tenantId for tenant jobs', async () => {
    const err = thrown(() => createSchedule().cron('t', 'external', noop, { scope: 'tenant' }));
    expect(err.code).toBe('SCHEDULE_TENANT_REQUIRED');
    const s = harness((tenantId) => ({ tenantId }), noop);
    expect((await rejection(s.trigger('t', { at: T0 }))).code).toBe('SCHEDULE_TENANT_REQUIRED');
    expect((await rejection(s.execute(message('t')))).code).toBe('SCHEDULE_TENANT_REQUIRED');
  });

  it('rejects a tenantId on global jobs', async () => {
    const s = harness((tenantId) => ({ tenantId }), noop).cron('g', 'external', noop);
    expect((await rejection(s.trigger('g', { at: T0, tenantId: 'a' }))).code).toBe('SCHEDULE_INVALID_OPTIONS');
    expect((await rejection(s.execute(message('g', 'a')))).code).toBe('SCHEDULE_INVALID_MESSAGE');
  });

  it('re-resolves on every delivery and skips tenants suspended after enqueue', async () => {
    let active = true;
    let ran = 0;
    const queued: unknown[] = [];
    const s = createSchedule({
      dispatch: (o) => queued.push(o),
      tenants: { resolve: async (tenantId) => (active ? { tenantId } : null) },
    }).cron('t', 'external', () => ran++, { scope: 'tenant' });
    expect((await s.trigger('t', { at: T0, tenantId: 'a' })).status).toBe('dispatched');
    expect((await s.execute(queued[0])).status).toBe('completed');
    active = false;
    expect(await s.execute(queued[0])).toMatchObject({ status: 'skipped', reason: 'tenant-inactive' });
    expect(ran).toBe(1);
  });

  it('skips absent and explicitly inactive tenants', async () => {
    for (const result of [null, undefined, { tenantId: 'a', status: 'suspended' }, { status: 'denied' }]) {
      const s = harness(() => result as ScheduleTenant, () => { throw new Error('ran'); });
      expect(await s.trigger('t', { at: T0, tenantId: 'a' })).toMatchObject({ reason: 'tenant-inactive' });
    }
    const s = harness((tenantId) => ({ tenantId, status: 'active' }), noop);
    expect((await s.trigger('t', { at: T0, tenantId: 'a' })).status).toBe('completed');
  });

  it('fails closed on mismatched or malformed tenants and on resolver errors', async () => {
    let ran = 0;
    for (const result of [{ tenantId: 'b' }, {}, 'a']) {
      const s = harness(() => result as ScheduleTenant, () => ran++);
      expect((await rejection(s.execute(message('t', 'a')))).code).toBe('SCHEDULE_TENANT_MISMATCH');
    }
    const boom = new Error('db down');
    const s = harness(() => Promise.reject(boom), () => ran++);
    expect(await rejection(s.execute(message('t', 'a')))).toBe(boom);
    expect(ran).toBe(0);
  });

  it('leaves tenant jobs out of timer and tick evaluation', async () => {
    const s = createSchedule({ tenants: { resolve: (tenantId) => ({ tenantId }) } })
      .cron('t', '* * * * *', noop, { scope: 'tenant' });
    expect(await s.tick({ at: T0 })).toEqual([]);
  });
});

describe('tenant binding', () => {
  it('stores the resolved tenant unchanged as a hidden own property of fresh state', async () => {
    const tenant = Object.freeze({ tenantId: 'a', path: [], data: {}, source: 'job' });
    const states: ScheduleRun['state'][] = [];
    const s = harness(() => tenant, (run) => void states.push(run.state));
    await s.execute(message('t', 'a'));
    await s.execute(message('t', 'a'));
    const [first, second] = states;
    expect(first).not.toBe(second);
    expect(first![TENANT_KEY]).toBe(tenant);
    expect(Object.getOwnPropertyDescriptor(first, TENANT_KEY)).toMatchObject({ enumerable: false, writable: false });
  });

  it('isolates concurrent tenants and clears ambient context for global jobs', async () => {
    const als = new AsyncLocalStorage<ScheduleTenant | undefined>();
    const seen: [string | undefined, string | undefined][] = [];
    const handler = async (run: ScheduleRun) => {
      await new Promise((r) => setTimeout(r, 1));
      seen.push([run.tenantId, als.getStore()?.tenantId]);
    };
    const s = createSchedule({
      tenants: { resolve: (tenantId) => ({ tenantId }), run: (tenant, fn) => als.run(tenant, fn) },
    })
      .cron('t', 'external', handler, { scope: 'tenant' })
      .cron('g', 'external', handler);
    await als.run({ tenantId: 'ambient' }, () =>
      Promise.all([s.execute(message('t', 'a')), s.trigger('t', { at: T0, tenantId: 'b' }), s.execute(message('g')), s.trigger('g', { at: T0 })])
    );
    expect(seen).toHaveLength(4);
    for (const [expected, actual] of seen) expect(actual).toBe(expected);
  });

  it('waits for the handler even when the scope wrapper drops its promise', async () => {
    const boom = new Error('late');
    const s = createSchedule({
      tenants: { resolve: (tenantId) => ({ tenantId }), run: (_t, fn) => { void Promise.resolve(fn()).catch(noop); return undefined as never; } },
    }).cron('g', 'external', async () => { await Promise.resolve(); throw boom; });
    expect(await rejection(s.execute(message('g')))).toBe(boom);
  });

  it('accepts a typed tenant through inference', async () => {
    interface Acme { readonly tenantId: string; readonly plan: string }
    const plans: (string | undefined)[] = [];
    const run = <R>(tenant: Acme | undefined, fn: () => R): R => { plans.push(tenant?.plan); return fn(); };
    const s = createSchedule({ tenants: { resolve: (tenantId): Acme => ({ tenantId, plan: 'pro' }), run } })
      .cron('t', 'external', noop, { scope: 'tenant' });
    await s.execute(message('t', 'a'));
    expect(plans).toEqual(['pro']);
  });

  it('fails when the scope wrapper never calls the handler', async () => {
    const s = createSchedule({
      tenants: { resolve: (tenantId) => ({ tenantId }), run: () => undefined as never },
    }).cron('g', 'external', noop);
    expect((await rejection(s.execute(message('g')))).code).toBe('SCHEDULE_INVALID_OPTIONS');
  });

  it('never binds a tenant other than the requested one', async () => {
    const id = fc.constantFrom('a', 'b', 'c');
    await fc.assert(
      fc.property(fc.array(fc.tuple(id, id), { minLength: 1, maxLength: 8 }), async (pairs) => {
        for (const [asked, given] of pairs) {
          const bound: unknown[] = [];
          const s = harness(() => ({ tenantId: given }), (run) => void bound.push((run.state[TENANT_KEY] as ScheduleTenant).tenantId));
          const result = await s.execute(message('t', asked)).then((o) => o.status, (e: unknown) => (e as { code: string }).code);
          expect(result).toBe(asked === given ? 'completed' : 'SCHEDULE_TENANT_MISMATCH');
          expect(bound).toEqual(asked === given ? [asked] : []);
        }
      }),
      { seed: 42, numRuns: 25 }
    );
  });
});
