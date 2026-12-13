import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type RouteHandler,
} from '@nextrush/types';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileExecutor } from '../segment-trie';

function makeContext(opts: { hasSetNext?: boolean; onJson?: (v: unknown) => void } = {}): {
  ctx: Context & DispatchMarkerCarrier;
  getNextFn: () => () => Promise<void>;
} {
  let storedNext: () => Promise<void> = () => Promise.resolve();
  const base: Record<string | symbol, unknown> = {
    method: 'GET',
    path: '/',
    status: 200,
    responded: false,
    headers: {},
    params: {},
    state: {},
    json(data: unknown) {
      base.responded = true;
      opts.onJson?.(data);
    },
    send(data: unknown) {
      base.responded = true;
      opts.onJson?.(data);
    },
    html() {
      base.responded = true;
    },
    redirect() {
      base.responded = true;
    },
    set() {},
    get() {
      return undefined;
    },
    next: () => storedNext(),
  };
  if (opts.hasSetNext !== false) {
    base.setNext = (fn: () => Promise<void>) => {
      storedNext = fn;
    };
  }
  return {
    ctx: base as unknown as Context & DispatchMarkerCarrier,
    getNextFn: () => storedNext,
  };
}

type LayerMode = 'syncPass' | 'syncNext' | 'asyncNext' | 'shortCircuit' | 'onionAfter' | 'throwSync' | 'throwAsync' | 'doubleNext';

async function oracleExecute(
  layers: readonly LayerMode[],
  ctx: Context,
  trace: string[],
  valueToReturn: unknown
): Promise<void> {
  const fns: Middleware[] = layers.map((mode, i) => {
    return (c: Context, next: () => Promise<void>): Promise<void> => {
      if (mode === 'throwSync') {
        trace.push(`mw${i}:throwSync`);
        throw new Error(`err-${i}`);
      }
      if (mode === 'throwAsync') {
        trace.push(`mw${i}:throwAsync`);
        return Promise.reject(new Error(`err-${i}`));
      }
      if (mode === 'shortCircuit') {
        trace.push(`mw${i}:short`);
        c.status = 200 + i;
        return RESOLVED_PROMISE;
      }
      if (mode === 'doubleNext') {
        trace.push(`mw${i}:double`);
        return (async () => {
          await next();
          await next();
        })();
      }
      if (mode === 'asyncNext') {
        return (async () => {
          await Promise.resolve();
          trace.push(`mw${i}:before`);
          await next();
          trace.push(`mw${i}:after`);
        })();
      }
      if (mode === 'onionAfter') {
        return (async () => {
          trace.push(`mw${i}:before`);
          await next();
          trace.push(`mw${i}:after`);
        })();
      }
      if (mode === 'syncPass') {
        trace.push(`mw${i}:sync`);
        return next();
      }
      trace.push(`mw${i}:ctxNext`);
      return c.next();
    };
  });

  let idx = 0;
  const run = async (i: number): Promise<void> => {
    if (i >= fns.length) {
      trace.push('handler');
      if (valueToReturn !== undefined) ctx.json(valueToReturn);
      return;
    }
    const fn = fns[i]!;
    let called = false;
    const stepNext = async (): Promise<void> => {
      if (called) throw new Error('next() called multiple times');
      called = true;
      await run(++idx);
    };
    ctx.setNext?.(stepNext);
    await fn(ctx, stepNext);
  };
  await run(0);
}

describe('WS-1A — unrolled compileExecutor parity, RESOLVED_PROMISE identity, and concurrency', () => {
  it('sync-identity cell: returns exact RESOLVED_PROMISE reference for 0, 1, 2, 3, and 4 synchronous middleware layers', async () => {
    for (const count of [0, 1, 2, 3, 4]) {
      const mws: Middleware[] = Array.from({ length: count }, (_v, idx) => (ctx: Context) => {
        (ctx.state as { order: number[] }).order.push(idx);
        return ctx.next();
      });
      const executor = compileExecutor((ctx) => {
        (ctx.state as { order: number[] }).order.push(99);
        ctx.json({ count });
      }, mws);

      const { ctx, getNextFn } = makeContext();
      (ctx.state as { order: number[] }).order = [];
      const res = executor(ctx);

      expect(res).toBe(RESOLVED_PROMISE);
      expect((ctx.state as { order: number[] }).order).toEqual([
        ...Array.from({ length: count }, (_v, i) => i),
        99,
      ]);
      expect(ctx.responded).toBe(true);
      if (count === 0) {
        expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
      } else {
        await expect(getNextFn()()).rejects.toThrow('next() called multiple times');
      }
    }
  });

  it('differential property oracle across len=0..5 for sync/async/throw/short-circuit/onion/doubleNext', async () => {
    const modeArb = fc.constantFrom<LayerMode>(
      'syncPass',
      'syncNext',
      'asyncNext',
      'shortCircuit',
      'onionAfter',
      'throwSync',
      'throwAsync',
      'doubleNext'
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(modeArb, { minLength: 0, maxLength: 5 }),
        fc.boolean(),
        fc.option(fc.integer({ min: 1, max: 100 }), { nil: undefined }),
        async (modes, asyncHandler, retVal) => {
          const oracleTrace: string[] = [];
          const actualTrace: string[] = [];
          const oracleCtx = makeContext();
          const actualCtx = makeContext();

          let oracleErr: string | undefined;
          try {
            await oracleExecute(modes, oracleCtx.ctx, oracleTrace, retVal);
          } catch (e) {
            oracleErr = e instanceof Error ? e.message : String(e);
          }

          const mws: Middleware[] = modes.map((mode, i) => {
            return (c: Context, next: () => Promise<void>): Promise<void> => {
              if (mode === 'throwSync') {
                actualTrace.push(`mw${i}:throwSync`);
                throw new Error(`err-${i}`);
              }
              if (mode === 'throwAsync') {
                actualTrace.push(`mw${i}:throwAsync`);
                return Promise.reject(new Error(`err-${i}`));
              }
              if (mode === 'shortCircuit') {
                actualTrace.push(`mw${i}:short`);
                c.status = 200 + i;
                return RESOLVED_PROMISE;
              }
              if (mode === 'doubleNext') {
                actualTrace.push(`mw${i}:double`);
                return (async () => {
                  await next();
                  await next();
                })();
              }
              if (mode === 'asyncNext') {
                return (async () => {
                  await Promise.resolve();
                  actualTrace.push(`mw${i}:before`);
                  await next();
                  actualTrace.push(`mw${i}:after`);
                })();
              }
              if (mode === 'onionAfter') {
                return (async () => {
                  actualTrace.push(`mw${i}:before`);
                  await next();
                  actualTrace.push(`mw${i}:after`);
                })();
              }
              if (mode === 'syncPass') {
                actualTrace.push(`mw${i}:sync`);
                return next();
              }
              actualTrace.push(`mw${i}:ctxNext`);
              return c.next();
            };
          });

          const handler: RouteHandler = ((c: Context) => {
            actualTrace.push('handler');
            if (retVal !== undefined) {
              if (asyncHandler) return Promise.resolve(retVal) as unknown as void;
              return retVal as unknown as void;
            }
            return asyncHandler ? (Promise.resolve() as unknown as void) : undefined;
          }) as RouteHandler;

          const executor = compileExecutor(handler, mws);
          let actualErr: string | undefined;
          try {
            await executor(actualCtx.ctx);
          } catch (e) {
            actualErr = e instanceof Error ? e.message : String(e);
          }

          expect(actualErr).toBe(oracleErr);
          expect(actualTrace).toEqual(oracleTrace);
          expect(actualCtx.ctx.status).toBe(oracleCtx.ctx.status);
          expect(actualCtx.ctx.responded).toBe(oracleCtx.ctx.responded);
          if (modes.length > 0) {
            await expect(actualCtx.getNextFn()()).rejects.toThrow('next() called multiple times');
          } else {
            await expect(actualCtx.getNextFn()()).resolves.toBeUndefined();
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it('50-concurrent uneven-delay interleaving property preserves strict per-request isolation across len=1..3', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 3 }),
        fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 50, maxLength: 50 }),
        async (mwCount, delays) => {
          const mws: Middleware[] = Array.from({ length: mwCount }, (_v, idx) => async (ctx, next) => {
            const st = ctx.state as { id: number; log: number[] };
            await new Promise((r) => setTimeout(r, (st.id + idx) % 4));
            st.log.push(idx);
            await next();
            st.log.push(100 + idx);
          });
          const executor = compileExecutor(async (ctx) => {
            const st = ctx.state as { id: number; log: number[] };
            await new Promise((r) => setTimeout(r, delays[st.id] ?? 0));
            st.log.push(999);
            ctx.json({ id: st.id });
          }, mws);

          const expected: number[] = [
            ...Array.from({ length: mwCount }, (_v, i) => i),
            999,
            ...Array.from({ length: mwCount }, (_v, i) => 100 + (mwCount - 1 - i)),
          ];

          await Promise.all(
            delays.map(async (_d, reqId) => {
              let jsonOut: unknown;
              const { ctx, getNextFn } = makeContext({
                onJson: (v) => {
                  jsonOut = v;
                },
              });
              ctx.state = { id: reqId, log: [] };
              await executor(ctx);
              expect((ctx.state as { log: number[] }).log).toEqual(expected);
              expect(jsonOut).toEqual({ id: reqId });
              await expect(getNextFn()()).rejects.toThrow('next() called multiple times');
            })
          );
        }
      ),
      { numRuns: 25 }
    );
  });
});
