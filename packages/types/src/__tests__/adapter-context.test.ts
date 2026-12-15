import { describe, expectTypeOf, it } from 'vitest';
import type { AdapterContext, FetchContext } from '../adapter-context';
import type { Context } from '../context';

describe('AdapterContext', () => {
  it('extends Context and adds markResponded(), which a plain Context lacks', () => {
    expectTypeOf<AdapterContext>().toMatchTypeOf<Context>();
    expectTypeOf<AdapterContext['markResponded']>().toEqualTypeOf<() => void>();
    expectTypeOf<Context>().not.toMatchTypeOf<AdapterContext>();
    expectTypeOf<Context>().not.toMatchTypeOf<FetchContext>();
    expectTypeOf<AdapterContext>().not.toMatchTypeOf<FetchContext>();
    expectTypeOf<FetchContext>().toMatchTypeOf<AdapterContext>();
    expectTypeOf<FetchContext>().toMatchTypeOf<Context>();
    expectTypeOf<FetchContext['getResponse']>().toEqualTypeOf<() => Response>();
    expectTypeOf<FetchContext['waitUntil']>().toEqualTypeOf<
      ((promise: Promise<unknown>) => void) | undefined
    >();
    expectTypeOf<FetchContext['env']>().toEqualTypeOf<unknown>();
  });
});
