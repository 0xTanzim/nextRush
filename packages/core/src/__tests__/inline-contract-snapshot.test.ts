import { describe, expect, it } from 'vitest';
import type { Context, StandardSchemaV1 } from '@nextrush/types';
import { expandInlineContractEntries } from '../compiler/inline-contract';

function makeContext(query: Record<string, unknown>, body?: unknown): Context {
  return {
    method: 'POST',
    path: '/items',
    status: 200,
    responded: false,
    headers: {},
    params: {},
    query,
    body,
  } as unknown as Context;
}

describe('inline contract schema snapshot caching', () => {
  it('reads prototype ~standard getter once at registration rather than on every request', async () => {
    let getterCalls = 0;
    const proto = {};
    Object.defineProperty(proto, '~standard', {
      enumerable: true,
      get() {
        getterCalls++;
        return {
          version: 1,
          vendor: 'lazy-test',
          validate(value: unknown) {
            const v = value as { page?: string } | null | undefined;
            if (typeof v?.page === 'string' && v.page.length > 0) {
              return { value: { page: Number(v.page) } };
            }
            return { issues: [{ message: 'page required', path: ['page'] }] };
          },
        };
      },
    });
    const schema = Object.create(proto) as StandardSchemaV1<unknown, { page: number }>;

    const entries = expandInlineContractEntries([
      { query: schema },
      async () => {},
    ]);
    const validateStage = entries.find((e) => typeof e === 'function') as (
      ctx: Context,
      next: () => Promise<void>
    ) => Promise<void>;

    const callsAfterCompile = getterCalls;
    for (let i = 0; i < 5; i++) {
      const ctx = makeContext({ page: String(i + 1) });
      await validateStage(ctx, async () => {});
      expect(ctx.query).toEqual({ page: i + 1 });
    }

    expect(callsAfterCompile).toBeGreaterThanOrEqual(1);
    expect(getterCalls).toBe(callsAfterCompile);
  });

  it('supports async validators and rejects malformed validator results', async () => {
    const asyncSchema: StandardSchemaV1<unknown, { ok: boolean }> = {
      '~standard': {
        version: 1,
        vendor: 'async-test',
        async validate(value: unknown) {
          await Promise.resolve();
          return { value: { ok: Boolean(value) } };
        },
      },
    };
    const malformedSchema: StandardSchemaV1<unknown, unknown> = {
      '~standard': {
        version: 1,
        vendor: 'bad-test',
        validate() {
          return 'not-an-object' as never;
        },
      },
    };

    const okEntries = expandInlineContractEntries([{ body: asyncSchema }, async () => {}]);
    const okStage = okEntries.find((e) => typeof e === 'function') as (
      ctx: Context,
      next: () => Promise<void>
    ) => Promise<void>;
    const okCtx = makeContext({}, 1);
    await okStage(okCtx, async () => {});
    expect(okCtx.body).toEqual({ ok: true });

    const badEntries = expandInlineContractEntries([{ body: malformedSchema }, async () => {}]);
    const badStage = badEntries.find((e) => typeof e === 'function') as (
      ctx: Context,
      next: () => Promise<void>
    ) => Promise<void>;
    const badCtx = makeContext({}, 1);
    await expect(badStage(badCtx, async () => {})).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });

  it('does not assimilate a thenable returned as the coerced value of a sync validator', async () => {
    let thenCalled = false;
    const thenableValue = {
      then(resolve: (v: unknown) => void) {
        thenCalled = true;
        resolve({ hijacked: true });
      },
    };
    const syncThenableSchema: StandardSchemaV1<unknown, unknown> = {
      '~standard': {
        version: 1,
        vendor: 'sync-thenable',
        validate() {
          return { value: thenableValue };
        },
      },
    };

    const entries = expandInlineContractEntries([{ body: syncThenableSchema }, async () => {}]);
    const stage = entries.find((e) => typeof e === 'function') as (
      ctx: Context,
      next: () => Promise<void>
    ) => Promise<void>;
    const ctx = makeContext({}, { raw: true });
    await stage(ctx, async () => {});

    expect(thenCalled).toBe(false);
    expect(ctx.body).toBe(thenableValue);
  });
});
