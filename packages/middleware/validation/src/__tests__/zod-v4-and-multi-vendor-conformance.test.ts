import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  isStandardSchema,
  readStandardSchema,
  runStandardSchemaSyncOrAsync,
} from '@nextrush/shared/schema';
import type { Context, StandardSchemaV1 } from '@nextrush/types';

import { validate, validated } from '../validate';

function makeContext(body: unknown, query: Record<string, string> = {}): Context {
  const store = new Map<string, unknown>();
  return {
    method: 'POST',
    path: '/items',
    url: new URL('http://localhost/items'),
    params: {},
    query,
    headers: new Headers({ 'content-type': 'application/json' }),
    body,
    status: 200,
    responded: false,
    set: (k: string, v: unknown) => store.set(k, v),
    get: (k: string) => store.get(k),
  } as unknown as Context;
}

describe('real Zod v4 + multi-vendor Standard Schema V1 conformance', () => {
  it('accepts real installed Zod v4 lazy prototype-getter schemas via readStandardSchema, isStandardSchema, and validate()', async () => {
    const schema = z.object({
      title: z.string().min(2),
      count: z.coerce.number().int().positive(),
    });

    const snapshot = readStandardSchema(schema);
    expect(snapshot).toBeDefined();
    expect(snapshot?.version).toBe(1);
    expect(snapshot?.vendor).toBe('zod');
    expect(isStandardSchema(schema)).toBe(true);

    const okResult = await runStandardSchemaSyncOrAsync(
      schema,
      { title: 'Widget', count: '3' },
      (value) => ({ value }),
      (issues) => ({ issues }),
    );
    expect(okResult).toEqual({ value: { title: 'Widget', count: 3 } });

    const mw = validate({ body: schema });
    const ctx = makeContext({ title: 'Widget', count: '5' });
    let calledNext = false;
    await mw(ctx, async () => {
      calledNext = true;
    });
    expect(calledNext).toBe(true);
    expect(validated(ctx).body).toEqual({ title: 'Widget', count: 5 });

    const badCtx = makeContext({ title: 'x', count: 0 });
    await expect(mw(badCtx, async () => undefined)).rejects.toThrow();
  });

  it('supports callable ArkType-shaped functions, plain Valibot-shaped objects, and async Effect-shaped schemas identically', async () => {
    const arkCallable = Object.assign((v: unknown) => v, {
      '~standard': {
        version: 1 as const,
        vendor: 'arktype',
        validate: (v: unknown) =>
          typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>).tag === 'string'
            ? { value: { tag: ((v as Record<string, unknown>).tag as string).toUpperCase() } }
            : { issues: [{ message: 'tag required' }] },
      },
    }) as unknown as StandardSchemaV1<unknown, { readonly tag: string }>;

    const effectAsync: StandardSchemaV1<unknown, { readonly id: number }> = {
      '~standard': {
        version: 1,
        vendor: 'effect',
        validate: async (v: unknown) => {
          const id = Number((v as Record<string, unknown> | null)?.id);
          return Number.isInteger(id) && id > 0 ? { value: { id } } : { issues: [{ message: 'positive int' }] };
        },
      },
    };

    const mw = validate({ body: arkCallable, query: effectAsync });
    const ctx = makeContext({ tag: 'alpha' }, { id: '42' });
    await mw(ctx, async () => undefined);
    expect(validated(ctx).body).toEqual({ tag: 'ALPHA' });
    expect(validated(ctx).query).toEqual({ id: 42 });
  });

  it('rejects non-plain schema containers and hostile own-getter ~standard schemas without firing getters', () => {
    let getterHits = 0;
    const hostile = Object.defineProperty({}, '~standard', {
      enumerable: true,
      get() {
        getterHits += 1;
        return { version: 1, vendor: 'evil', validate: (v: unknown) => ({ value: v }) };
      },
    });
    expect(() => validate({ body: hostile as unknown as StandardSchemaV1 })).toThrow();
    expect(getterHits).toBe(0);
    expect(() => validate([] as unknown as { body: StandardSchemaV1 })).toThrow();

    let mapGetterHits = 0;
    const getterMap = Object.defineProperty({}, 'body', {
      enumerable: true,
      get() {
        mapGetterHits += 1;
        return z.object({ ok: z.boolean() });
      },
    });
    expect(() => validate(getterMap as unknown as { body: StandardSchemaV1 })).toThrow();
    expect(mapGetterHits).toBe(0);
  });
});
