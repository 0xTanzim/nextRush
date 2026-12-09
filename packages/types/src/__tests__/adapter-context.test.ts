import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AdapterContext, FetchContext } from '../adapter-context';
import type { Context } from '../context';

describe('AdapterContext', () => {
  it('extends Context and adds markResponded()', () => {
    expectTypeOf<AdapterContext>().toMatchTypeOf<Context>();
    expectTypeOf<AdapterContext['markResponded']>().toEqualTypeOf<() => void>();
  });
});

describe('FetchContext', () => {
  it('extends AdapterContext and adds getResponse() plus optional waitUntil/env', () => {
    expectTypeOf<FetchContext>().toMatchTypeOf<AdapterContext>();
    expectTypeOf<FetchContext>().toMatchTypeOf<Context>();
    expectTypeOf<FetchContext['getResponse']>().toEqualTypeOf<() => Response>();
    expectTypeOf<FetchContext['waitUntil']>().toEqualTypeOf<
      ((promise: Promise<unknown>) => void) | undefined
    >();
  });

  it('is satisfiable by a minimal fetch-context stub (markResponded + getResponse)', () => {
    const partial: Pick<FetchContext, 'markResponded' | 'getResponse'> = {
      markResponded: () => undefined,
      getResponse: () => new Response('ok'),
    };
    partial.markResponded();
    expect(partial.getResponse().status).toBe(200);
  });
});
