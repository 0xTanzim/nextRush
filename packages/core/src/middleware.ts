import {
  type Context,
  type Middleware,
  type Next,
} from '@nextrush/types';
import {
  createCursorMiddlewareRunner,
  createEmptyMiddlewareRunner,
  createFourMiddlewareRunner,
  createSingleMiddlewareRunner,
  createThreeMiddlewareRunner,
  createTwoMiddlewareRunner,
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

  if (len === 4) {
    const first = stack[0];
    const second = stack[1];
    const third = stack[2];
    const fourth = stack[3];
    if (first && second && third && fourth) {
      return createFourMiddlewareRunner(
        first,
        second,
        third,
        fourth,
        warnDoubleResponse,
        terminalLast
      );
    }
  }

  return createCursorMiddlewareRunner(stack, warnDoubleResponse, terminalLast);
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
