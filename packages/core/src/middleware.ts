import {
  DISPATCH_SETTLED_SYNC,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type Middleware,
  type Next,
} from '@nextrush/types';
import {
  createEmptyMiddlewareRunner,
  createSingleMiddlewareRunner,
  createThreeMiddlewareRunner,
  createTwoMiddlewareRunner,
  emitDoubleResponseWarning,
  invokeUnrolledStep,
  rejectMultipleNext,
} from './middleware-fastpaths';

export type ComposedMiddleware = (ctx: Context, next?: Next) => Promise<void>;

export interface ComposeOptions {
  warnDoubleResponse?: boolean;
}

export function compose(middleware: Middleware[], options?: ComposeOptions): ComposedMiddleware {
  return composePipeline(middleware, options?.warnDoubleResponse ?? false, false);
}

export function composePipeline(
  middleware: Middleware[],
  warnDoubleResponse: boolean,
  terminalLast: boolean
): ComposedMiddleware {
  if (!Array.isArray(middleware)) {
    throw new TypeError('Middleware stack must be an array');
  }

  for (const fn of middleware) {
    if (typeof fn !== 'function') {
      throw new TypeError('Middleware must be a function');
    }
  }

  const stack = [...middleware];
  const len = stack.length;

  if (len === 0) {
    return createEmptyMiddlewareRunner();
  }

  if (len === 1) {
    const only = stack[0];
    if (only) {
      return createSingleMiddlewareRunner(only, warnDoubleResponse);
    }
  }

  if (len === 2) {
    const first = stack[0];
    const second = stack[1];
    if (first && second) {
      return createTwoMiddlewareRunner(first, second, warnDoubleResponse, terminalLast);
    }
  }

  if (len === 3) {
    const first = stack[0];
    const second = stack[1];
    const third = stack[2];
    if (first && second && third) {
      return createThreeMiddlewareRunner(first, second, third, warnDoubleResponse, terminalLast);
    }
  }

  return function composedMiddleware(ctx: Context, next?: Next): Promise<void> {
    let index = -1;

    function dispatch(i: number, prevNext?: Next): Promise<void> {
      if (i <= index) {
        return rejectMultipleNext();
      }
      index = i;

      // WHY: Omit trailing nextFn/dispatch(len) so terminal directSyncHandler stays active.
      if (terminalLast && i === len - 1 && next === undefined) {
        return invokeUnrolledStep(stack[i]!, ctx, undefined, prevNext);
      }

      const fn = i < len ? stack[i] : i === len ? next : undefined;
      if (fn === undefined) {
        if (!next) {
          (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
        }
        return RESOLVED;
      }

      const nextFn = (): Promise<void> => {
        if (warnDoubleResponse && ctx.responded) {
          emitDoubleResponseWarning(i);
        }
        return dispatch(i + 1, nextFn);
      };

      return invokeUnrolledStep(fn, ctx, nextFn, prevNext);
    }

    return dispatch(0);
  };
}

export function isMiddleware(fn: unknown): fn is Middleware {
  return typeof fn === 'function';
}

export function flattenMiddleware(arr: (Middleware | Middleware[])[]): Middleware[] {
  const flattened = arr.flat(10);
  for (const fn of flattened) {
    if (typeof fn !== 'function') {
      throw new TypeError(`Invalid middleware: expected function, got ${typeof fn}`);
    }
  }
  return flattened;
}
