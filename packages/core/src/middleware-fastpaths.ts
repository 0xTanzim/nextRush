import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type Next,
} from '@nextrush/types';
import { toError } from './error-handler';
import type { ComposedMiddleware } from './middleware';

export const MULTIPLE_NEXT_MESSAGE = 'next() called multiple times';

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
    return rejectSyncError(err);
  }
}

function finishUnrolledChain(ctx: Context, next?: Next): Promise<void> {
  if (!next) {
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
    return RESOLVED;
  }
  return next();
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
  if (terminalLast) {
    return function composedSingleTerminal(ctx: Context, next?: Next): Promise<void> {
      if (next === undefined) {
        return invokeTerminalStep(only, ctx);
      }
      let called = false;

      const nextFn = (): Promise<void> => {
        if (called) {
          return rejectMultipleNext();
        }
        called = true;
        checkDoubleResponse(warnDoubleResponse, ctx, 0);
        return finishUnrolledChain(ctx, next);
      };

      return invokeEntryStep(only, ctx, nextFn);
    };
  }

  return function composedSingle(ctx: Context, next?: Next): Promise<void> {
    let called = false;

    const nextFn = (): Promise<void> => {
      if (called) {
        return rejectMultipleNext();
      }
      called = true;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);
      return finishUnrolledChain(ctx, next);
    };

    return invokeEntryStep(only, ctx, nextFn);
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
      let called = false;

      const next0 = (): Promise<void> => {
        if (called) {
          return rejectMultipleNext();
        }
        called = true;
        checkDoubleResponse(warnDoubleResponse, ctx, 0);
        return invokeTerminalStep(second, ctx);
      };

      return invokeEntryStep(first, ctx, next0);
    };
  }

  return function composedTwo(ctx: Context, next?: Next): Promise<void> {
    let calledMask = 0;

    const next0 = (): Promise<void> => {
      if ((calledMask & 1) !== 0) {
        return rejectMultipleNext();
      }
      calledMask |= 1;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);
      const next1 = (): Promise<void> => {
        if ((calledMask & 2) !== 0) {
          return rejectMultipleNext();
        }
        calledMask |= 2;
        checkDoubleResponse(warnDoubleResponse, ctx, 1);
        return finishUnrolledChain(ctx, next);
      };
      return invokeUnrolledStep(second, ctx, next1, true);
    };

    return invokeEntryStep(first, ctx, next0);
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

    const next0 = (): Promise<void> => {
      if ((calledMask & 1) !== 0) {
        return rejectMultipleNext();
      }
      calledMask |= 1;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);

      const next1 = (): Promise<void> => {
        if ((calledMask & 2) !== 0) {
          return rejectMultipleNext();
        }
        calledMask |= 2;
        checkDoubleResponse(warnDoubleResponse, ctx, 1);

        if (terminalLast && next === undefined) {
          return invokeTerminalStep(third, ctx);
        }
        const next2 = (): Promise<void> => {
          if ((calledMask & 4) !== 0) {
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

    return invokeEntryStep(first, ctx, next0);
  };
}
