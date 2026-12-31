import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { StandardSchemaResult, StandardSchemaV1 } from '@nextrush/schema';
import { defineTenancy, header, okTenant } from '../index.js';
import { createTestTenant, seedTestTenant } from '../testing.js';
import { INVALID_RECORD, failure, fakeReq, headerReq, ref, run, thrown } from './_helpers.js';

interface Plan {
  plan: string;
  seats: number;
}

function checkPlan(value: unknown): StandardSchemaResult<Plan> {
  const v = value as Partial<Plan> | null;
  if (typeof v?.plan !== 'string' || typeof v.seats !== 'number') {
    return { issues: [{ message: 'invalid plan', path: ['plan'] }] };
  }
  return { value: { plan: v.plan, seats: v.seats } };
}

function customSchema(
  vendor: string,
  validate: (value: unknown) => StandardSchemaResult<Plan> | Promise<StandardSchemaResult<Plan>>
): StandardSchemaV1<unknown, Plan> {
  return { '~standard': { version: 1, vendor, validate } };
}

function withData<T>(data: unknown, schema?: StandardSchemaV1<unknown, T>) {
  const base = defineTenancy('schema-test').from(header());
  if (schema !== undefined) {
    return base
      .schema(schema)
      .resolve(() => okTenant('t', data as never))
      .build();
  }
  return base.resolve(() => okTenant('t', data)).build();
}

describe('Standard Schema validation', () => {
  const schemas: [string, StandardSchemaV1<unknown, Plan>][] = [
    ['zod', z.object({ plan: z.string(), seats: z.number() })],
    ['arktype', type({ plan: 'string', seats: 'number' })],
    ['valibot-shaped', Object.assign(customSchema('valibot', checkPlan), { kind: 'schema', type: 'object' })],
    ['async custom', customSchema('custom', async (v) => checkPlan(v))],
  ];

  it.each(schemas)('accepts valid and rejects invalid data with %s', async (_name, schema) => {
    const tenant = await withData({ plan: 'pro', seats: 3 }, schema).resolve(ref('a', 'header:x-tenant-id'));
    expect(tenant.data).toEqual({ plan: 'pro', seats: 3 });
    const err = await failure(() =>
      withData({ plan: 'internal-secret', seats: 'many' }, schema).resolve(ref('a', 'header:x-tenant-id'))
    );
    expect(err).toMatchObject(INVALID_RECORD);
    expect((err as Error).message).not.toContain('internal-secret');
  });

  it('stores transformed output and validates once per L1 miss', async () => {
    let runs = 0;
    const tenancy = defineTenancy('transform-once')
      .from(header())
      .schema(
        customSchema('custom', (v) => {
          runs += 1;
          const result = checkPlan(v);
          return result.issues !== undefined
            ? result
            : { value: { ...result.value, plan: result.value.plan.toUpperCase() } };
        })
      )
      .resolve(() => okTenant('t', { plan: 'pro', seats: 1 }))
      .cache({ ttlMs: 60_000 })
      .build();
    await tenancy.resolve(ref('a', 'header:x-tenant-id'));
    expect((await tenancy.resolve(ref('a', 'header:x-tenant-id'))).data.plan).toBe('PRO');
    expect(runs).toBe(1);
  });

  it('infers tenant data from a transforming schema whose input differs', async () => {
    const schema = z.object({ seats: z.string() }).transform(({ seats }) => ({ seats: Number(seats) }));
    const admitted: number[] = [];
    const tenancy = defineTenancy('transform-infer')
      .from(header())
      .schema(schema)
      .resolve(() => okTenant('t', { seats: '3' }))
      .admit((tenant) => {
        admitted.push(tenant.data.seats + 1);
        return true;
      })
      .build();
    const req = headerReq('a');
    await run(tenancy.middleware(), req);
    const seats: number = tenancy.require(req).data.seats;
    expect(seats).toBe(3);
    expect(admitted).toEqual([4]);
  });

  it('maps a throwing validator to an invalid record', async () => {
    const schema = customSchema('custom', () => {
      throw new Error('validator crashed');
    });
    expect(await failure(() => withData({}, schema).resolve(ref('a', 'header:x-tenant-id')))).toMatchObject(
      INVALID_RECORD
    );
  });

  it('counts async validation against timeoutMs', async () => {
    const tenancy = defineTenancy('timeout-schema')
      .from(header())
      .schema(customSchema('custom', () => new Promise(() => undefined)))
      .resolve(() => okTenant('t', { plan: 'pro', seats: 1 }))
      .limits({ timeoutMs: 15 })
      .build();
    expect(await failure(() => tenancy.resolve(ref('a', 'header:x-tenant-id')))).toMatchObject({
      code: 'TENANT_RESOLVER_TIMEOUT',
    });
  });

  it('rejects excessive nesting depth and accepts primitive JSON data', async () => {
    let deep: unknown = {};
    for (let i = 0; i < 40; i++) deep = { deep };
    expect(await failure(() => withData(deep).resolve(ref('a', 'header:x-tenant-id')))).toMatchObject(
      INVALID_RECORD
    );
    expect((await withData('shard-1').resolve(ref('a', 'header:x-tenant-id'))).data).toBe('shard-1');
  });
});

describe('createTestTenant and seedTestTenant', () => {
  it('builds a frozen Day-Zero tenant without source field and seeds ctx state', () => {
    expect(createTestTenant()).toEqual({ tenantId: 'tenant-test', path: [], data: {} });
    const tenant = createTestTenant<Plan>({
      tenantId: 'acme',
      path: [{ kind: 'org', id: 'o1' }],
      data: { plan: 'pro', seats: 2 },
      region: 'eu',
      cell: 'eu-cell-1',
      version: 3,
    });
    expect(tenant).toEqual({
      tenantId: 'acme',
      path: [{ kind: 'org', id: 'o1' }],
      data: { plan: 'pro', seats: 2 },
      region: 'eu',
      cell: 'eu-cell-1',
      version: 3,
    });
    expect(Object.isFrozen(tenant.data)).toBe(true);
    expect(thrown(() => createTestTenant({ tenantId: '' }))).toMatchObject(INVALID_RECORD);

    const ctx = fakeReq();
    expect(seedTestTenant(ctx, tenant)).toBe(tenant);
  });
});
