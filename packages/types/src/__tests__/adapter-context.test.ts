import { describe, expectTypeOf, it } from 'vitest';
import type { AdapterContext, FetchContext } from '../adapter-context';
import type { Context } from '../context';

describe('AdapterContext', () => {
  it('extends Context and adds markResponded(), which a plain Context lacks', () => {
    expectTypeOf<AdapterContext>().toExtend<Context>();
    expectTypeOf<AdapterContext['markResponded']>().toEqualTypeOf<() => void>();
    expectTypeOf<Context>().not.toExtend<AdapterContext>();
    expectTypeOf<Context>().not.toExtend<FetchContext>();
    expectTypeOf<AdapterContext>().not.toExtend<FetchContext>();
    expectTypeOf<FetchContext>().toExtend<AdapterContext>();
    expectTypeOf<FetchContext>().toExtend<Context>();
    expectTypeOf<FetchContext['getResponse']>().toEqualTypeOf<() => Response>();
    expectTypeOf<FetchContext['waitUntil']>().toEqualTypeOf<
      ((promise: Promise<unknown>) => void) | undefined
    >();
    expectTypeOf<FetchContext['env']>().toEqualTypeOf<unknown>();
  });
});
