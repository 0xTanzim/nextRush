import type { Context, Middleware, Next } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import {
  MULTIPLE_NEXT_MESSAGE,
  createFourMiddlewareRunner,
  createSingleMiddlewareRunner,
  createThreeMiddlewareRunner,
  createTwoMiddlewareRunner,
} from '../executor/middleware-fastpaths';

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

describe('unrolled middleware runners spend next() synchronously on entry throw', () => {
  it.each([
    ['single', (mw: Middleware, _tail: Middleware[]) => createSingleMiddlewareRunner(mw, false, false), 0],
    ['two', (mw: Middleware, tail: Middleware[]) => createTwoMiddlewareRunner(mw, tail[0]!, false, false), 1],
    ['two-terminal', (mw: Middleware, tail: Middleware[]) => createTwoMiddlewareRunner(mw, tail[0]!, false, true), 1],
    ['three', (mw: Middleware, tail: Middleware[]) => createThreeMiddlewareRunner(mw, tail[0]!, tail[1]!, false, false), 2],
    ['three-terminal', (mw: Middleware, tail: Middleware[]) => createThreeMiddlewareRunner(mw, tail[0]!, tail[1]!, false, true), 2],
    ['four', (mw: Middleware, tail: Middleware[]) => createFourMiddlewareRunner(mw, tail[0]!, tail[1]!, tail[2]!, false, false), 3],
    ['four-terminal', (mw: Middleware, tail: Middleware[]) => createFourMiddlewareRunner(mw, tail[0]!, tail[1]!, tail[2]!, false, true), 3],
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
});
