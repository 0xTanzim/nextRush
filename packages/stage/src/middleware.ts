import type { Context, Middleware, Next, SecurityAuditCheck } from '@nextrush/types';
import {
  ROUTES_OWNER_KEY,
  ROUTES_OWNERS_KEY,
  SECURITY_AUDIT,
  SECURITY_AUDITS_KEY,
} from '@nextrush/stage-meta';
import {
  createCursorMiddlewareRunner,
  createEmptyMiddlewareRunner,
  createSingleMiddlewareRunner,
  emitDoubleResponseWarning,
  invokeTerminalStep,
  rejectMultipleNext,
  rejectSyncError,
} from './middleware-fastpaths.js';
import { RESOLVED_PROMISE } from './settle.js';

export { stampMiddlewareMeta, type StampMiddlewareMetaOptions } from '@nextrush/stage-meta';

export type ComposedMiddleware = (ctx: Context, next?: Next) => Promise<void>;

export interface ComposeOptions {
  warnDoubleResponse?: boolean;
}

export function compose(middleware: Middleware[], options?: ComposeOptions): ComposedMiddleware {
  return composePipeline(middleware, options?.warnDoubleResponse ?? false, false);
}

type OwnerBearing = Record<symbol, unknown>;

function collectOwners(fn: Middleware, into: Set<unknown>): void {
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

function collectAudits(fn: Middleware, into: Set<SecurityAuditCheck>): void {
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

const SETTLED_BIT = 1 << 30;

function runTerminalLayer(
  fn: Middleware,
  ctx: Context,
  warnDoubleResponse: boolean,
  warnIndex: number
): Promise<void> {
  if (warnDoubleResponse && ctx.responded) {
    emitDoubleResponseWarning(warnIndex);
  }
  return invokeTerminalStep(fn, ctx);
}

function createPairTerminalRunner(
  first: Middleware,
  last: Middleware,
  warnDoubleResponse: boolean
): ComposedMiddleware {
  const fallback = createCursorMiddlewareRunner([first, last], warnDoubleResponse, true);
  return function composedPairTerminal(ctx: Context, outer?: Next): Promise<void> {
    if (outer !== undefined) {
      return fallback(ctx, outer);
    }
    let state = 0;
    const nextFn = (): Promise<void> => {
      if (state !== 0) {
        return rejectMultipleNext();
      }
      state = 1;
      return runTerminalLayer(last, ctx, warnDoubleResponse, 0);
    };
    const hasSetNext = ctx.setNext !== undefined;
    if (hasSetNext) {
      ctx.setNext!(nextFn);
    }
    let pending: Promise<void>;
    try {
      const result = first(ctx, nextFn);
      if (result === RESOLVED_PROMISE || result === undefined) {
        state |= 2;
        return RESOLVED_PROMISE;
      }
      pending = Promise.resolve(result);
    } catch (err: unknown) {
      state |= 2;
      if (hasSetNext) {
        ctx.setNext!(rejectMultipleNext);
      }
      return rejectSyncError(err);
    }
    return state === 1
      ? pending
      : pending.then(
          (v) => {
            state |= 2;
            return v;
          },
          (err: unknown) => {
            state |= 2;
            throw err;
          }
        );
  };
}

function createTripleTerminalRunner(
  f0: Middleware,
  f1: Middleware,
  f2: Middleware,
  warnDoubleResponse: boolean,
  fallback: ComposedMiddleware
): ComposedMiddleware {
  return function composedTripleTerminal(ctx: Context, outer?: Next): Promise<void> {
    if (outer !== undefined) return fallback(ctx, outer);
    let mask = 0;
    const hasSetNext = ctx.setNext !== undefined;
    const nLast = (): Promise<void> => {
      if ((mask & (SETTLED_BIT | 2)) !== 0) return rejectMultipleNext();
      mask |= 2;
      return runTerminalLayer(f2, ctx, warnDoubleResponse, 1);
    };
    const n0 = (): Promise<void> => {
      if ((mask & (SETTLED_BIT | 1)) !== 0) return rejectMultipleNext();
      mask |= 1;
      if (warnDoubleResponse && ctx.responded) emitDoubleResponseWarning(0);
      if (hasSetNext) ctx.setNext!(nLast);
      try {
        const r = f1(ctx, nLast);
        if (r === RESOLVED_PROMISE || r === undefined) return (mask |= 2), RESOLVED_PROMISE;
        const p = Promise.resolve(r);
        return (mask & 2) !== 0
          ? p
          : p.then(
              (v) => ((mask |= 2), v),
              (err: unknown) => {
                mask |= 2;
                throw err;
              }
            );
      } catch (err: unknown) {
        return (mask |= 2), rejectSyncError(err);
      }
    };
    if (hasSetNext) ctx.setNext!(n0);
    try {
      const r = f0(ctx, n0);
      if (r === RESOLVED_PROMISE || r === undefined) return (mask |= SETTLED_BIT), RESOLVED_PROMISE;
      const p = Promise.resolve(r);
      return (mask & 3) === 3
        ? p
        : p.then(
            (v) => ((mask |= SETTLED_BIT), v),
            (err: unknown) => {
              mask |= SETTLED_BIT;
              throw err;
            }
          );
    } catch (err: unknown) {
      mask |= SETTLED_BIT;
      if (hasSetNext) ctx.setNext!(rejectMultipleNext);
      return rejectSyncError(err);
    }
  };
}

function createUnrolledTerminalRunner(
  stack: readonly Middleware[],
  warnDoubleResponse: boolean
): ComposedMiddleware {
  const len = stack.length;
  const fallback = createCursorMiddlewareRunner(stack, warnDoubleResponse, true);
  const f0 = stack[0]!;
  const f1 = stack[1]!;
  const f2 = stack[2]!;
  if (len === 3) return createTripleTerminalRunner(f0, f1, f2, warnDoubleResponse, fallback);
  const f3 = stack[3]!;
  const f4 = stack[4];
  const f5 = stack[5];
  const allBits = (1 << (len - 1)) - 1;
  const lastFn = len === 4 ? f3 : len === 5 ? f4! : f5!;
  const lastIdx = len - 2;
  const lastBit = 1 << lastIdx;

  return function composedSmallTerminal(ctx: Context, outer?: Next): Promise<void> {
    if (outer !== undefined) return fallback(ctx, outer);
    let mask = 0;
    const hasSetNext = ctx.setNext !== undefined;
    const settleBit = (p: Promise<void>, bit: number): Promise<void> =>
      (mask & bit) !== 0
        ? p
        : p.then(
            (v) => ((mask |= bit), v),
            (err: unknown) => {
              mask |= bit;
              throw err;
            }
          );
    const runMid = (fn: Middleware, nextFn: Next, bit: number): Promise<void> => {
      if (hasSetNext) ctx.setNext!(nextFn);
      try {
        const r = fn(ctx, nextFn);
        if (r === RESOLVED_PROMISE || r === undefined) return (mask |= bit), RESOLVED_PROMISE;
        return settleBit(Promise.resolve(r), bit);
      } catch (err: unknown) {
        return (mask |= bit), rejectSyncError(err);
      }
    };
    const nLast = (): Promise<void> => {
      if ((mask & (SETTLED_BIT | lastBit)) !== 0) return rejectMultipleNext();
      mask |= lastBit;
      return runTerminalLayer(lastFn, ctx, warnDoubleResponse, lastIdx);
    };
    const nextAfter2 =
      len === 6
        ? (): Promise<void> => {
            if ((mask & (SETTLED_BIT | 8)) !== 0) return rejectMultipleNext();
            mask |= 8;
            if (warnDoubleResponse && ctx.responded) emitDoubleResponseWarning(3);
            return runMid(f4!, nLast, 16);
          }
        : nLast;
    const nextAfter1 =
      len >= 5
        ? (): Promise<void> => {
            if ((mask & (SETTLED_BIT | 4)) !== 0) return rejectMultipleNext();
            mask |= 4;
            if (warnDoubleResponse && ctx.responded) emitDoubleResponseWarning(2);
            return runMid(f3, nextAfter2, 8);
          }
        : nLast;
    const n1 = (): Promise<void> => {
      if ((mask & (SETTLED_BIT | 2)) !== 0) return rejectMultipleNext();
      mask |= 2;
      if (warnDoubleResponse && ctx.responded) emitDoubleResponseWarning(1);
      return runMid(f2, nextAfter1, 4);
    };
    const n0 = (): Promise<void> => {
      if ((mask & (SETTLED_BIT | 1)) !== 0) return rejectMultipleNext();
      mask |= 1;
      if (warnDoubleResponse && ctx.responded) emitDoubleResponseWarning(0);
      return runMid(f1, n1, 2);
    };
    if (hasSetNext) ctx.setNext!(n0);
    try {
      const r = f0(ctx, n0);
      if (r === RESOLVED_PROMISE || r === undefined) return (mask |= SETTLED_BIT), RESOLVED_PROMISE;
      const p = Promise.resolve(r);
      return (mask & allBits) === allBits ? p : settleBit(p, SETTLED_BIT);
    } catch (err: unknown) {
      mask |= SETTLED_BIT;
      if (hasSetNext) ctx.setNext!(rejectMultipleNext);
      return rejectSyncError(err);
    }
  };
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

  if (len === 2 && terminalLast) {
    const first = stack[0];
    const last = stack[1];
    if (first && last) {
      return createPairTerminalRunner(first, last, warnDoubleResponse);
    }
  }

  if (len >= 3 && len <= 6 && terminalLast) {
    return createUnrolledTerminalRunner(stack, warnDoubleResponse);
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
