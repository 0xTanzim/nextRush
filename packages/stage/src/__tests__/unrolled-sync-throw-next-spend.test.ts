import type { Context, Middleware, Next } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import {
  MULTIPLE_NEXT_MESSAGE,
  createCursorMiddlewareRunner,
  createSingleMiddlewareRunner,
} from '../middleware-fastpaths.js';
import { composePipeline } from '../middleware.js';

function makeCtx(): Context {
  return {
    method: 'GET',
    path: '/test',
    status: 200,
    responded: false,
    params: {},
    setNext() {},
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
});
