import { describe, expect, it } from 'vitest';
import type { Context, Middleware } from '@nextrush/types';
import { createSingleMiddlewareRunner } from '../middleware-fastpaths';

function makeMinimalCtx(): Context {
  let currentNext: (() => Promise<void>) | undefined;
  return {
    responded: false,
    setNext(fn: () => Promise<void>) {
      currentNext = fn;
    },
    next() {
      return currentNext ? currentNext() : Promise.resolve();
    },
  } as unknown as Context;
}

describe('middleware-fastpaths re-entrant entry throw isolation', () => {
  it('does not mark an outer pending middleware settled when a nested runner throws synchronously', async () => {
    const innerRunner = createSingleMiddlewareRunner(() => {
      throw new Error('inner-sync-boom');
    }, false);

    let outerNextError: unknown;
    let capturedNext: (() => Promise<void>) | undefined;
    let releaseOuter!: () => void;
    const outerGate = new Promise<void>((resolve) => {
      releaseOuter = resolve;
    });

    const outerRunner = createSingleMiddlewareRunner(((_ctx, next) => {
      capturedNext = next;
      void innerRunner(makeMinimalCtx()).catch(() => undefined);
      return outerGate.then(() => next()).catch((err: unknown) => {
        outerNextError = err;
      });
    }) as Middleware, false);

    const pending = outerRunner(makeMinimalCtx(), async () => undefined);
    expect(capturedNext).toBeDefined();
    releaseOuter();
    await pending;

    expect(outerNextError).toBeUndefined();
  });
});
