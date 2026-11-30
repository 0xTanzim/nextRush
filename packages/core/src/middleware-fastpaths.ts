/**
 * @nextrush/core - Specialized Middleware Composition Fast Paths
 *
 * Dedicated fast-path runners for zero, single, and two-middleware stacks.
 * Unrolls dispatch recursions and dynamic indexing while strictly preserving
 * every Koa-style observable invariant and error contract.
 *
 * @packageDocumentation
 */

import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type Next,
} from '@nextrush/types';
import type { ComposedMiddleware } from './middleware';

/**
 * Rejection message shared across all composition paths.
 * Asserted by downstream tests and contracts.
 */
export const MULTIPLE_NEXT_MESSAGE = 'next() called multiple times';

/** Reject duplicate `next()` invocations with shared error message (`@internal`). */
export function rejectMultipleNext(): Promise<void> {
  return Promise.reject(new Error(MULTIPLE_NEXT_MESSAGE));
}

/** Reject synchronous middleware throws cleanly (`@internal`). */
export function rejectSyncError(err: unknown): Promise<void> {
  return Promise.reject(err instanceof Error ? err : new Error(String(err)));
}

function checkDoubleResponse(warn: boolean, ctx: Context, index: number): void {
  if (warn && ctx.responded) {
    emitDoubleResponseWarning(index);
  }
}

function invokeEntryStep(mw: Middleware, ctx: Context, nextFn: Next): Promise<void> {
  if (ctx.setNext) {
    ctx.setNext(nextFn);
  }
  try {
    const result = mw(ctx, nextFn);
    return result === undefined || result === RESOLVED ? RESOLVED : Promise.resolve(result);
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

function invokeUnrolledStep(
  mw: Middleware,
  ctx: Context,
  stepNext: Next,
  restoreNext: Next
): Promise<void> {
  if (ctx.setNext) {
    ctx.setNext(stepNext);
  }
  try {
    const result = mw(ctx, stepNext);
    if (result === undefined || result === RESOLVED) {
      if (ctx.setNext) {
        ctx.setNext(restoreNext);
      }
      return RESOLVED;
    }
    return Promise.resolve(result);
  } catch (err: unknown) {
    if (ctx.setNext) {
      ctx.setNext(restoreNext);
    }
    return rejectSyncError(err);
  }
}

/**
 * Emit the double-response warning for the middleware at `index`.
 */
export function emitDoubleResponseWarning(index: number): void {
  console.warn(
    `[nextrush] Middleware at index ${String(index)} called next() after the response was already committed. ` +
      'Downstream middleware may attempt to write to an already-finished response. ' +
      'Either await next() to delegate downstream, or send a response without calling next().'
  );
}

/**
 * Fast-path runner for zero middleware.
 */
export function createEmptyMiddlewareRunner(): ComposedMiddleware {
  return function composedEmpty(ctx: Context, next?: Next): Promise<void> {
    return finishUnrolledChain(ctx, next);
  };
}

/**
 * Fast-path runner for exactly one middleware.
 *
 * Avoids allocating the recursive `dispatch` closure and the per-call index
 * comparison of the general path while preserving every observable semantic:
 *   - Per-invocation double-call protection (`called`);
 *   - The same guarded thunk passed as `next` and wired to `ctx.setNext`;
 *   - Double-response warning when enabled;
 *   - Synchronous throw conversion to `Promise.reject`.
 */
export function createSingleMiddlewareRunner(
  only: Middleware,
  warnDoubleResponse: boolean
): ComposedMiddleware {
  return function composedSingle(ctx: Context, next?: Next): Promise<void> {
    let called = false; // PER-INVOCATION guard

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

/**
 * Fast-path runner for exactly two middleware.
 *
 * Unrolls recursive `dispatch` into two direct call frames while preserving:
 *   - Per-invocation double-call protection (`called0`/`called1`);
 *   - Per-invocation double-response warning per index;
 *   - `ctx.setNext` wiring per middleware with proper restoration on unwinding;
 *   - Synchronous throw conversion to `Promise.reject`.
 */
export function createTwoMiddlewareRunner(
  first: Middleware,
  second: Middleware,
  warnDoubleResponse: boolean
): ComposedMiddleware {
  return function composedTwo(ctx: Context, next?: Next): Promise<void> {
    let called0 = false;
    let called1 = false;

    const next1 = (): Promise<void> => {
      if (called1) {
        return rejectMultipleNext();
      }
      called1 = true;
      checkDoubleResponse(warnDoubleResponse, ctx, 1);
      return finishUnrolledChain(ctx, next);
    };

    const next0 = (): Promise<void> => {
      if (called0) {
        return rejectMultipleNext();
      }
      called0 = true;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);
      return invokeUnrolledStep(second, ctx, next1, next0);
    };

    return invokeEntryStep(first, ctx, next0);
  };
}

/**
 * Fast-path runner for exactly three middleware.
 *
 * Unrolls recursive `dispatch` into three direct call frames while preserving:
 *   - Per-invocation double-call protection (`called0`/`called1`/`called2`);
 *   - Per-invocation double-response warning per index;
 *   - `ctx.setNext` wiring per middleware with proper restoration on unwinding;
 *   - Synchronous throw conversion to `Promise.reject`.
 */
export function createThreeMiddlewareRunner(
  first: Middleware,
  second: Middleware,
  third: Middleware,
  warnDoubleResponse: boolean
): ComposedMiddleware {
  return function composedThree(ctx: Context, next?: Next): Promise<void> {
    let called0 = false;
    let called1 = false;
    let called2 = false;

    const next2 = (): Promise<void> => {
      if (called2) {
        return rejectMultipleNext();
      }
      called2 = true;
      checkDoubleResponse(warnDoubleResponse, ctx, 2);
      return finishUnrolledChain(ctx, next);
    };

    const next1 = (): Promise<void> => {
      if (called1) {
        return rejectMultipleNext();
      }
      called1 = true;
      checkDoubleResponse(warnDoubleResponse, ctx, 1);
      return invokeUnrolledStep(third, ctx, next2, next1);
    };

    const next0 = (): Promise<void> => {
      if (called0) {
        return rejectMultipleNext();
      }
      called0 = true;
      checkDoubleResponse(warnDoubleResponse, ctx, 0);
      return invokeUnrolledStep(second, ctx, next1, next0);
    };

    return invokeEntryStep(first, ctx, next0);
  };
}
