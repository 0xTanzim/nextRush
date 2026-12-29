import type { Context, Middleware, Next } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import {
  MULTIPLE_NEXT_MESSAGE,
  createCursorMiddlewareRunner,
  createSingleMiddlewareRunner,
} from '../middleware-fastpaths.js';
import { composePipeline } from '../middleware.js';

function makeCtx(): Context {
  let currentNext: Next | undefined;
  return {
    method: 'GET',
    path: '/test',
    status: 200,
    responded: false,
    params: {},
    setNext(fn: Next) {
      currentNext = fn;
    },
    next() {
      return currentNext ? currentNext() : Promise.resolve();
    },
  } as unknown as Context;
}

describe('middleware runners spend next() synchronously on entry throw', () => {
  it.each([
    ['single', (mw: Middleware, _tail: Middleware[]) => createSingleMiddlewareRunner(mw, false, false), 0],
    ['two', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, false), 1],
    ['two-terminal', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, true), 1],
    ['pair-terminal-composed', (mw: Middleware, tail: Middleware[]) => composePipeline([mw, ...tail], false, true), 1],
    ['three', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, false), 2],
    ['three-terminal', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, true), 2],
    ['four', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, false), 3],
    ['four-terminal', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, true), 3],
    ['five', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, false), 4],
    ['five-terminal', (mw: Middleware, tail: Middleware[]) => createCursorMiddlewareRunner([mw, ...tail], false, true), 4],
  ] as const)('rejects captured next() synchronously after %s entry throws', async (_label, build, tailCount) => {
    let capturedNext: Next | undefined;
    let ranAfterThrow = 0;

    const first: Middleware = (_ctx, next) => {
      capturedNext = next;
      throw new Error('boom');
    };
    const tail: Middleware[] = Array.from({ length: tailCount }, () => {
      return async (_ctx: Context, next?: Next) => {
        ranAfterThrow += 1;
        if (next) await next();
      };
    });

    const runner = build(first, tail);
    const entryPromise = runner(makeCtx());
    const lateNextPromise = capturedNext!();

    await expect(entryPromise).rejects.toThrow('boom');
    await expect(lateNextPromise).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
    expect(ranAfterThrow).toBe(0);
  });

  it('rejects captured next() after async pair-terminal entry settles and allows single async call', async () => {
    let capturedNext: Next | undefined;
    let runs = 0;
    const runner = composePipeline(
      [
        async (_ctx, next) => {
          capturedNext = next;
          await Promise.resolve();
        },
        () => {
          runs += 1;
        },
      ],
      false,
      true
    );

    await runner(makeCtx());
    await expect(capturedNext!()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
    expect(runs).toBe(0);

    let okRuns = 0;
    const okRunner = composePipeline(
      [
        (_ctx, next) =>
          Promise.resolve().then(() => {
            capturedNext = next;
            return next();
          }),
        () => {
          okRuns += 1;
        },
      ],
      false,
      true
    );
    await okRunner(makeCtx());
    await expect(capturedNext!()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
    expect(okRuns).toBe(1);
  });

  it.each([3, 4, 5, 6, 7, 8])(
    'enforces per-layer double-next, short-circuit spend, and sync/async ordering for %i-stage terminal chains',
    async (len) => {
      const order: string[] = [];
      const stack: Middleware[] = Array.from({ length: len }, (_, i) =>
        i === len - 1
          ? () => {
              order.push('last');
            }
          : (ctx, next) => {
              order.push(`in-${i}`);
              const p = i % 2 === 0 ? ctx.next() : next();
              order.push(`out-${i}`);
              return p;
            }
      );
      const runner = composePipeline(stack, false, true);
      await runner(makeCtx());
      const expected = [
        ...Array.from({ length: len - 1 }, (_, i) => `in-${i}`),
        'last',
        ...Array.from({ length: len - 1 }, (_, i) => `out-${len - 2 - i}`),
      ];
      expect(order).toEqual(expected);

      let savedNext0: Next | undefined;
      let releaseInner!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseInner = resolve;
      });
      const raceStack: Middleware[] = Array.from({ length: len }, (_, i) => {
        if (i === 0) {
          return async (_ctx, next) => {
            savedNext0 = next;
            await next();
          };
        }
        if (i === 1) {
          return async (_ctx, next) => {
            await gate;
            await next();
          };
        }
        if (i === len - 1) return () => undefined;
        return (_ctx, next) => next();
      });
      const raceRunner = composePipeline(raceStack, false, true);
      const inflight = raceRunner(makeCtx());
      await expect(savedNext0!()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
      releaseInner();
      await inflight;

      let shortCircuitNext: Next | undefined;
      let lastRan = 0;
      const shortStack: Middleware[] = Array.from({ length: len }, (_, i): Middleware => {
        if (i === 1) {
          return (_ctx, next) => {
            shortCircuitNext = next;
          };
        }
        if (i === len - 1) {
          return () => {
            lastRan += 1;
          };
        }
        return (_ctx, next) => next();
      });
      const shortRunner = composePipeline(shortStack, false, true);
      await shortRunner(makeCtx());
      await expect(shortCircuitNext!()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
      expect(lastRan).toBe(0);

      let capturedBeforeAsyncSettle: Next | undefined;
      const asyncShortStack: Middleware[] = Array.from({ length: len }, (_, i) => {
        if (i === 1) {
          return async (_ctx, next) => {
            capturedBeforeAsyncSettle = next;
            await Promise.resolve();
          };
        }
        if (i === len - 1) {
          return () => {
            lastRan += 1;
          };
        }
        return (_ctx, next) => next();
      });
      const asyncShortRunner = composePipeline(asyncShortStack, false, true);
      await asyncShortRunner(makeCtx());
      await expect(capturedBeforeAsyncSettle!()).rejects.toThrow(MULTIPLE_NEXT_MESSAGE);
      expect(lastRan).toBe(0);
    }
  );

  it.each([3, 4, 5, 6])(
    'spends downstream next() when f1 short-circuits or throws while f0 is still active (length %i)',
    async (len) => {
      const modes = [
        'sync-short-circuit',
        'sync-throw',
        'async-short-circuit',
        'async-throw',
      ] as const;
      for (const mode of modes) {
        for (const via of ['captured', 'ctx.next'] as const) {
          let terminalRan = false;
          let secondErr: unknown;
          const f0: Middleware = async (ctx, next) => {
            try {
              await next();
            } catch {
              secondErr = undefined;
            }
            try {
              await (via === 'captured' ? next() : ctx.next());
            } catch (err) {
              secondErr = err;
            }
          };
          const f1: Middleware = () => {
            if (mode === 'sync-short-circuit') return undefined;
            if (mode === 'sync-throw') throw new Error('f1-sync-boom');
            if (mode === 'async-short-circuit') return Promise.resolve();
            return Promise.reject(new Error('f1-async-boom'));
          };
          const fillers: Middleware[] = Array.from({ length: len - 3 }, () => (_c, n) => n());
          const terminal: Middleware = () => {
            terminalRan = true;
          };
          await composePipeline([f0, f1, ...fillers, terminal], false, true)(makeCtx());
          expect(terminalRan, `${len}/${mode}/${via} ran terminal`).toBe(false);
          expect(secondErr, `${len}/${mode}/${via} error`).toBeInstanceOf(Error);
          expect((secondErr as Error).message, `${len}/${mode}/${via} msg`).toBe(
            MULTIPLE_NEXT_MESSAGE
          );
        }
      }
    }
  );
});
