import { MIDDLEWARE_META, ROUTES_OWNER_KEY, ROUTES_OWNERS_KEY, SECURITY_AUDIT, SECURITY_AUDITS_KEY, type Context, type Middleware, type MiddlewareMeta, type Next, type SecurityAuditCheck } from '@nextrush/types';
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

export interface StampMiddlewareMetaOptions {
  readonly configurable?: boolean;
}

export function stampMiddlewareMeta<T extends object>(
  fn: T,
  meta: MiddlewareMeta,
  options?: StampMiddlewareMetaOptions
): T {
  Object.defineProperty(fn, MIDDLEWARE_META, {
    value: meta,
    enumerable: false,
    ...(options?.configurable === true ? { configurable: true } : {}),
  });
  return fn;
}

export function compose(middleware: Middleware[], options?: ComposeOptions): ComposedMiddleware {
  return composePipeline(middleware, options?.warnDoubleResponse ?? false, false);
}

type OwnerBearing = Record<symbol, unknown>;

function collectOwners(
  fn: Middleware,
  into: Set<unknown>
): void {
  const rec = fn as unknown as OwnerBearing;
  const single = rec[ROUTES_OWNER_KEY];
  if (single !== undefined) into.add(single);
  const many = rec[ROUTES_OWNERS_KEY];
  if (Array.isArray(many)) {
    for (const owner of many) {
      if (owner !== undefined) into.add(owner);
    }
  }
}

function collectAudits(
  fn: Middleware,
  into: Set<SecurityAuditCheck>
): void {
  const rec = fn as unknown as OwnerBearing;
  const nested = rec[SECURITY_AUDITS_KEY];
  if (Array.isArray(nested)) {
    for (const check of nested) {
      if (typeof check === 'function') into.add(check as SecurityAuditCheck);
    }
    return;
  }
  const direct = rec[SECURITY_AUDIT];
  if (typeof direct === 'function') into.add(direct as SecurityAuditCheck);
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

  let owners: Set<unknown> | undefined;
  let audits: Set<SecurityAuditCheck> | undefined;
  for (const fn of stack) {
    const rec = fn as unknown as OwnerBearing;
    if (rec[ROUTES_OWNER_KEY] !== undefined || Array.isArray(rec[ROUTES_OWNERS_KEY])) {
      owners ??= new Set();
      collectOwners(fn, owners);
    }
    if (typeof rec[SECURITY_AUDIT] === 'function' || Array.isArray(rec[SECURITY_AUDITS_KEY])) {
      audits ??= new Set();
      collectAudits(fn, audits);
    }
  }

  const composed = buildComposed(stack, len, warnDoubleResponse, terminalLast);
  if (owners && owners.size > 0) {
    Object.defineProperty(composed, ROUTES_OWNERS_KEY, {
      value: Object.freeze([...owners]),
      enumerable: false,
    });
  }
  if (audits && audits.size > 0) {
    const checks = Object.freeze([...audits]);
    Object.defineProperty(composed, SECURITY_AUDITS_KEY, {
      value: checks,
      enumerable: false,
    });
    Object.defineProperty(composed, SECURITY_AUDIT, {
      value: () => {
        let firstWarn: { level: 'warn'; message: string } | undefined;
        for (const check of checks) {
          const verdict = check();
          if (verdict.level === 'throw') return verdict;
          if (verdict.level === 'warn' && firstWarn === undefined) firstWarn = verdict;
        }
        return firstWarn ?? { level: 'ok' as const };
      },
      enumerable: false,
    });
  }
  return composed;
}

function buildComposed(
  stack: Middleware[],
  len: number,
  warnDoubleResponse: boolean,
  terminalLast: boolean
): ComposedMiddleware {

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
