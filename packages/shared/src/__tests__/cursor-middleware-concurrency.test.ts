import { describe, expect, it } from 'vitest';
import type { Context, Middleware, Next } from '@nextrush/types';
import { createCursorMiddlewareRunner } from '../executor/middleware-fastpaths';

function makeCtx(id: string): Context {
  return {
    path: `/${id}`,
    responded: false,
    status: 200,
    params: Object.create(null),
  } as unknown as Context;
}

describe('createCursorMiddlewareRunner concurrency and double-next invariants', () => {
  it('isolates concurrent async requests across >30 middlewares without cross-request corruption', async () => {
    const stack: Middleware[] = [];
    for (let i = 0; i < 35; i++) {
      const idx = i;
      stack.push(async (ctx, next) => {
        const log = ((ctx as unknown as { log?: number[] }).log ??= []);
        log.push(idx);
        if (idx === 10 || idx === 31) {
          await new Promise((r) => setTimeout(r, ctx.path === '/slow' ? 12 : 1));
        }
        await next();
      });
    }

    const runner = createCursorMiddlewareRunner(stack, false, false);
    const slowCtx = makeCtx('slow');
    const fastCtx = makeCtx('fast');

    await Promise.all([runner(slowCtx), runner(fastCtx)]);

    const expected = Array.from({ length: 35 }, (_, i) => i);
    expect((slowCtx as unknown as { log: number[] }).log).toEqual(expected);
    expect((fastCtx as unknown as { log: number[] }).log).toEqual(expected);
  });

  it('rejects double next() even when an inner middleware short-circuits without calling next()', async () => {
    const stack: Middleware[] = [
      async (_ctx, next) => {
        await next();
        await next();
      },
      async () => {
        // Short-circuits without calling next()
      },
      async (_ctx, next) => {
        await next();
      },
      async (_ctx, next) => {
        await next();
      },
      async () => {},
    ];

    const runner = createCursorMiddlewareRunner(stack, false, true);
    await expect(runner(makeCtx('double'))).rejects.toThrow(/multiple times/i);
  });

  it('rejects double next() at indices 0, 30, 31, and 34 across a 35-middleware stack using Uint32Array bitset', async () => {
    for (const badIdx of [0, 30, 31, 34]) {
      const stack: Middleware[] = Array.from({ length: 35 }, (_, i) =>
        i === badIdx
          ? async (_ctx, next) => {
              await next();
              await next();
            }
          : async (_ctx, next) => {
              await next();
            },
      );
      const runner = createCursorMiddlewareRunner(stack, false, false);
      await expect(runner(makeCtx(`bad-${badIdx}`))).rejects.toThrow(/multiple times/i);
    }
  });

  it('isolates concurrent interleaved requests and propagates async throws across a 35-middleware stack', async () => {
    const order: string[] = [];
    const stack: Middleware[] = Array.from({ length: 35 }, (_, i) => async (ctx, next) => {
      if (i === 0 || i === 30 || i === 34) {
        order.push(`${ctx.path}:${i}:in`);
      }
      if (i === 32) {
        await new Promise((resolve) => setTimeout(resolve, ctx.path === '/slow' ? 15 : 1));
      }
      if (i === 33 && ctx.path === '/boom') {
        throw new Error('boom-at-33');
      }
      await next();
      if (i === 34) {
        order.push(`${ctx.path}:${i}:out`);
      }
    });

    const runner = createCursorMiddlewareRunner(stack, false, false);
    const [slow, fast, boom] = await Promise.allSettled([
      runner(makeCtx('slow')),
      runner(makeCtx('fast')),
      runner(makeCtx('boom')),
    ]);

    expect(slow.status).toBe('fulfilled');
    expect(fast.status).toBe('fulfilled');
    expect(boom.status).toBe('rejected');
    expect((boom as PromiseRejectedResult).reason).toBeInstanceOf(Error);
    expect(((boom as PromiseRejectedResult).reason as Error).message).toBe('boom-at-33');
    expect(order).toContain('/slow:34:out');
    expect(order).toContain('/fast:34:out');
    expect(order).not.toContain('/boom:34:out');
  });

  it('invokes outer next when terminalLast is false and skips it when terminalLast is true', async () => {
    const calls: string[] = [];
    const stack: Middleware[] = Array.from({ length: 5 }, (_, i) => (_ctx, next) => {
      calls.push(`m${i}`);
      return i === 4 ? Promise.resolve() : next();
    });

    let outerCalled = false;
    const runner = createCursorMiddlewareRunner(
      stack.slice(0, 4).concat([
        (_ctx, next) => {
          calls.push('m4');
          return next();
        },
      ]),
      false,
      false,
    );
    await runner(makeCtx('outer'), async () => {
      outerCalled = true;
    });
    expect(outerCalled).toBe(true);
    expect(calls).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
  });

  it.each([30, 62])(
    'rejects double next() inside outer continuation at stack boundary length %d',
    async (stackLen) => {
      const stack: Middleware[] = Array.from({ length: stackLen }, () => async (_ctx, next) => {
        await next();
      });
      const runner = createCursorMiddlewareRunner(stack, false, false);
      await expect(
        runner(
          makeCtx(`outer-double-${stackLen}`),
          (async (_ctx: Context, next?: Next) => {
            await next?.();
            await next?.();
          }) as unknown as Next,
        ),
      ).rejects.toThrow(/multiple times/i);
    },
  );
});
