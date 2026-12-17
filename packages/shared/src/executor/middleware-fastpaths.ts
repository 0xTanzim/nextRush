import {
  DISPATCH_SETTLED_SYNC,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type Next,
} from '@nextrush/types';
import { RESOLVED_PROMISE as RESOLVED } from '../settle.js';
import { toError } from '../error.js';
import type { ComposedMiddleware } from './middleware';

export const MULTIPLE_NEXT_MESSAGE = 'next() called multiple times';
const SETTLED_BIT = 1 << 30;

export function rejectMultipleNext(): Promise<void> {
  return Promise.reject(new Error(MULTIPLE_NEXT_MESSAGE));
}

export function rejectSyncError(err: unknown): Promise<void> {
  return Promise.reject(toError(err));
}

function checkDoubleResponse(warn: boolean, ctx: Context, index: number): void {
  if (warn && ctx.responded) {
    emitDoubleResponseWarning(index);
  }
}

export function invokeEntryStep(mw: Middleware, ctx: Context, nextFn: Next): Promise<void> {
  if (ctx.setNext !== undefined) {
    ctx.setNext(nextFn);
  }
  try {
    const result = mw(ctx, nextFn);
    return result === RESOLVED || result === undefined ? RESOLVED : Promise.resolve(result);
  } catch (err: unknown) {
    if (ctx.setNext !== undefined) {
      ctx.setNext(rejectMultipleNext);
    }
    return rejectSyncError(err);
  }
}

function settleEntryPromise(pending: Promise<void>, markSettled: () => void): Promise<void> {
  return pending.then(
    (v) => {
      markSettled();
      return v;
    },
    (err: unknown) => {
      markSettled();
      throw err;
    }
  );
}

function finishUnrolledChain(ctx: Context, next?: Next): Promise<void> {
  if (!next) {
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
    return RESOLVED;
  }
  try {
    return next();
  } catch (err: unknown) {
    return rejectSyncError(err);
  }
}

function awaitSpentNext(promise: Promise<void>, ctx: Context): Promise<void> {
  return promise.then(
    (v) => {
      ctx.setNext!(rejectMultipleNext);
      return v;
    },
    (err: unknown) => {
      ctx.setNext!(rejectMultipleNext);
      throw err;
    }
  );
}

export function invokeTerminalStep(mw: Middleware, ctx: Context): Promise<void> {
  try {
    const result = (mw as (ctx: Context, next?: Next) => Promise<void> | void)(ctx, undefined);
    if (result === RESOLVED || result === undefined) {
      return RESOLVED;
    }
    return Promise.resolve(result);
  } catch (err: unknown) {
    return rejectSyncError(err);
  }
}

export function invokeUnrolledStep(
  mw: Middleware,
  ctx: Context,
  stepNext: Next | undefined,
  spendOnSettle: boolean
): Promise<void> {
  const hasSetNext = ctx.setNext !== undefined;
  if (hasSetNext && stepNext !== undefined) {
    ctx.setNext!(stepNext);
  }
  const spend = hasSetNext && spendOnSettle;
  try {
    const result = (mw as (ctx: Context, next?: Next) => Promise<void> | void)(ctx, stepNext);
    if (result === RESOLVED || result === undefined) {
      if (spend) ctx.setNext!(rejectMultipleNext);
      return RESOLVED;
    }
    const promise = Promise.resolve(result);
    return spend ? awaitSpentNext(promise, ctx) : promise;
  } catch (err: unknown) {
    if (spend) ctx.setNext!(rejectMultipleNext);
    return rejectSyncError(err);
  }
}

export function emitDoubleResponseWarning(index: number): void {
  console.warn(
    `[nextrush] Middleware at index ${String(index)} called next() after the response was already committed.`
  );
}

export function createEmptyMiddlewareRunner(): ComposedMiddleware {
  return function composedEmpty(ctx: Context, next?: Next): Promise<void> {
    return finishUnrolledChain(ctx, next);
  };
}

export function createSingleMiddlewareRunner(
  only: Middleware,
  warnDoubleResponse: boolean,
  terminalLast = false
): ComposedMiddleware {
  const runSingle = function composedSingle(ctx: Context, next?: Next): Promise<void> {
    let calledMask = 0;

    const nextFn = (): Promise<void> => {
      if (calledMask !== 0) {
        return rejectMultipleNext();
      }
      calledMask |= 1;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);
      return finishUnrolledChain(ctx, next);
    };

    const res = invokeEntryStep(only, ctx, nextFn);
    if (res === RESOLVED) {
      calledMask |= SETTLED_BIT;
      return RESOLVED;
    }
    return calledMask === 1
      ? res
      : settleEntryPromise(res, () => {
          calledMask |= SETTLED_BIT;
        });
  };
  if (!terminalLast) return runSingle;
  return function composedSingleTerminal(ctx: Context, next?: Next): Promise<void> {
    return next === undefined ? invokeTerminalStep(only, ctx) : runSingle(ctx, next);
  };
}

export function createTwoMiddlewareRunner(
  first: Middleware,
  second: Middleware,
  warnDoubleResponse: boolean,
  terminalLast = false
): ComposedMiddleware {
  if (terminalLast) {
    return function composedTwoTerminal(ctx: Context): Promise<void> {
      let calledMask = 0;

      const next0 = (): Promise<void> => {
        if (calledMask !== 0) {
          return rejectMultipleNext();
        }
        calledMask |= 1;
        checkDoubleResponse(warnDoubleResponse, ctx, 0);
        return invokeTerminalStep(second, ctx);
      };

      const res = invokeEntryStep(first, ctx, next0);
      if (res === RESOLVED) {
        calledMask |= SETTLED_BIT;
        return RESOLVED;
      }
      return calledMask === 1
        ? res
        : settleEntryPromise(res, () => {
            calledMask |= SETTLED_BIT;
          });
    };
  }

  return function composedTwo(ctx: Context, next?: Next): Promise<void> {
    let calledMask = 0;

    const next0 = (): Promise<void> => {
      if ((calledMask & (1 | SETTLED_BIT)) !== 0) {
        return rejectMultipleNext();
      }
      calledMask |= 1;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);
      const next1 = (): Promise<void> => {
        if ((calledMask & (2 | SETTLED_BIT)) !== 0) {
          return rejectMultipleNext();
        }
        calledMask |= 2;
        checkDoubleResponse(warnDoubleResponse, ctx, 1);
        return finishUnrolledChain(ctx, next);
      };
      return invokeUnrolledStep(second, ctx, next1, true);
    };

    const res = invokeEntryStep(first, ctx, next0);
    if (res === RESOLVED) {
      calledMask |= SETTLED_BIT;
      return RESOLVED;
    }
    return calledMask === 3
      ? res
      : settleEntryPromise(res, () => {
          calledMask |= SETTLED_BIT;
        });
  };
}

export function createThreeMiddlewareRunner(
  first: Middleware,
  second: Middleware,
  third: Middleware,
  warnDoubleResponse: boolean,
  terminalLast = false
): ComposedMiddleware {
  return function composedThree(ctx: Context, next?: Next): Promise<void> {
    let calledMask = 0;
    const isTerminal = terminalLast && next === undefined;

    const next0 = (): Promise<void> => {
      if ((calledMask & (1 | SETTLED_BIT)) !== 0) {
        return rejectMultipleNext();
      }
      calledMask |= 1;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);

      const next1 = (): Promise<void> => {
        if ((calledMask & (2 | SETTLED_BIT)) !== 0) {
          return rejectMultipleNext();
        }
        calledMask |= 2;
        checkDoubleResponse(warnDoubleResponse, ctx, 1);

        if (isTerminal) {
          return invokeTerminalStep(third, ctx);
        }
        const next2 = (): Promise<void> => {
          if ((calledMask & (4 | SETTLED_BIT)) !== 0) {
            return rejectMultipleNext();
          }
          calledMask |= 4;
          checkDoubleResponse(warnDoubleResponse, ctx, 2);
          return finishUnrolledChain(ctx, next);
        };
        return invokeUnrolledStep(third, ctx, next2, true);
      };

      return invokeUnrolledStep(second, ctx, next1, true);
    };

    const res = invokeEntryStep(first, ctx, next0);
    if (res === RESOLVED) {
      calledMask |= SETTLED_BIT;
      return RESOLVED;
    }
    return calledMask === (isTerminal ? 3 : 7)
      ? res
      : settleEntryPromise(res, () => {
          calledMask |= SETTLED_BIT;
        });
  };
}

export function createFourMiddlewareRunner(
  first: Middleware,
  second: Middleware,
  third: Middleware,
  fourth: Middleware,
  warnDoubleResponse: boolean,
  terminalLast = false
): ComposedMiddleware {
  return function composedFour(ctx: Context, next?: Next): Promise<void> {
    let calledMask = 0;
    const isTerminal = terminalLast && next === undefined;

    const next0 = (): Promise<void> => {
      if ((calledMask & (1 | SETTLED_BIT)) !== 0) {
        return rejectMultipleNext();
      }
      calledMask |= 1;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);

      const next1 = (): Promise<void> => {
        if ((calledMask & (2 | SETTLED_BIT)) !== 0) {
          return rejectMultipleNext();
        }
        calledMask |= 2;
        checkDoubleResponse(warnDoubleResponse, ctx, 1);

        const next2 = (): Promise<void> => {
          if ((calledMask & (4 | SETTLED_BIT)) !== 0) {
            return rejectMultipleNext();
          }
          calledMask |= 4;
          checkDoubleResponse(warnDoubleResponse, ctx, 2);

          if (isTerminal) {
            return invokeTerminalStep(fourth, ctx);
          }
          const next3 = (): Promise<void> => {
            if ((calledMask & (8 | SETTLED_BIT)) !== 0) {
              return rejectMultipleNext();
            }
            calledMask |= 8;
            checkDoubleResponse(warnDoubleResponse, ctx, 3);
            return finishUnrolledChain(ctx, next);
          };
          return invokeUnrolledStep(fourth, ctx, next3, true);
        };

        return invokeUnrolledStep(third, ctx, next2, true);
      };

      return invokeUnrolledStep(second, ctx, next1, true);
    };

    const res = invokeEntryStep(first, ctx, next0);
    if (res === RESOLVED) {
      calledMask |= SETTLED_BIT;
      return RESOLVED;
    }
    return calledMask === (isTerminal ? 7 : 15)
      ? res
      : settleEntryPromise(res, () => {
          calledMask |= SETTLED_BIT;
        });
  };
}

export function createCursorMiddlewareRunner(
  stack: readonly Middleware[],
  warnDoubleResponse: boolean,
  terminalLast = false
): ComposedMiddleware {
  const len = stack.length;
  return function composedCursor(ctx: Context, outer?: Next): Promise<void> {
    let calledMask = 0;
    let calledCount = 0;
    let overflowSet: Set<number> | undefined;
    const expectedNexts = terminalLast && outer === undefined ? len - 1 : len;

    const makeStepNext = (i: number): Next => {
      return (): Promise<void> => {
        if ((calledMask & SETTLED_BIT) !== 0) {
          return rejectMultipleNext();
        }
        if (i < 30) {
          const bit = 1 << i;
          if ((calledMask & bit) !== 0) {
            return rejectMultipleNext();
          }
          calledMask |= bit;
        } else {
          overflowSet ??= new Set<number>();
          if (overflowSet.has(i)) {
            return rejectMultipleNext();
          }
          overflowSet.add(i);
        }
        calledCount++;
        checkDoubleResponse(warnDoubleResponse, ctx, i);
        return runStep(i + 1);
      };
    };

    const runStep = (i: number): Promise<void> => {
      if (terminalLast && i === len - 1 && outer === undefined) {
        return invokeTerminalStep(stack[i]!, ctx);
      }
      const fn = i < len ? stack[i] : i === len ? outer : undefined;
      if (fn === undefined) {
        if (outer === undefined) {
          (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
        }
        return RESOLVED;
      }
      const res = invokeUnrolledStep(fn, ctx, makeStepNext(i), i !== 0);
      if (i !== 0) {
        return res;
      }
      if (res === RESOLVED) {
        calledMask |= SETTLED_BIT;
        return RESOLVED;
      }
      return outer === undefined && calledCount === expectedNexts
        ? res
        : settleEntryPromise(res, () => {
            calledMask |= SETTLED_BIT;
          });
    };

    return runStep(0);
  };
}
