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
  invokeTerminalStep,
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
    // ax-allow: web-spec
    throw new TypeError('Middleware stack must be an array');
  }

  for (const fn of middleware) {
    if (typeof fn !== 'function') {
      // ax-allow: web-spec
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
      return createSingleMiddlewareRunner(only, warnDoubleResponse, terminalLast);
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

  const plan: DispatchPlan = { stack, len, warnDoubleResponse, terminalLast };
  return function composedMiddleware(ctx: Context, next?: Next): Promise<void> {
    return dispatchStep({ plan, ctx, outer: next, index: 0 }, 0);
  };
}

interface DispatchPlan {
  readonly stack: readonly Middleware[];
  readonly len: number;
  readonly warnDoubleResponse: boolean;
  readonly terminalLast: boolean;
}

interface DispatchState {
  readonly plan: DispatchPlan;
  readonly ctx: Context;
  readonly outer: Next | undefined;
  index: number;
}

function dispatchStep(state: DispatchState, i: number): Promise<void> {
  state.index = i;
  const ctx = state.ctx;
  const plan = state.plan;
  const len = plan.len;

  if (plan.terminalLast && i === len - 1 && state.outer === undefined) {
    return invokeTerminalStep(plan.stack[i]!, ctx);
  }

  const fn = i < len ? plan.stack[i] : i === len ? state.outer : undefined;
  if (fn === undefined) {
    if (state.outer === undefined) {
      (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
    }
    return RESOLVED;
  }

  return invokeUnrolledStep(fn, ctx, createNext(state, i), i !== 0);
}

function createNext(state: DispatchState, i: number): Next {
  return (): Promise<void> => {
    if (state.index > i) return rejectMultipleNext();
    if (state.plan.warnDoubleResponse && state.ctx.responded) emitDoubleResponseWarning(i);
    return dispatchStep(state, i + 1);
  };
}

export function isMiddleware(fn: unknown): fn is Middleware {
  return typeof fn === 'function';
}

export function flattenMiddleware(arr: (Middleware | Middleware[])[]): Middleware[] {
  const flattened = arr.flat(10);
  for (const fn of flattened) {
    if (typeof fn !== 'function') {
      // ax-allow: web-spec
      throw new TypeError(`Invalid middleware: expected function, got ${typeof fn}`);
    }
  }
  return flattened;
}
