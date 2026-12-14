import type {
  Context,
  HttpMethod,
  Middleware,
  ParamConstraintIR,
  ParamDescriptorIR,
  RouteHandler,
  RouteMetadata,
} from '@nextrush/types';
import { DISPATCH_SETTLED_SYNC, RESOLVED_PROMISE, type DispatchMarkerCarrier } from '@nextrush/types';
import type { ParamConstraintValidator } from './param-constraints';
import { settleHandlerReturn } from '@nextrush/types';

export const NodeType = {
  STATIC: 0,
  PARAM: 1,
  WILDCARD: 2,
} as const;

export type NodeType = (typeof NodeType)[keyof typeof NodeType];

export const BIT_WILDCARD = 1 << 28;
export const BIT_DEEP = 1 << 29;

export function methodToId(method: string): number {
  switch (method) {
    case 'GET':
      return 0;
    case 'POST':
      return 1;
    case 'PUT':
      return 2;
    case 'DELETE':
      return 3;
    case 'PATCH':
      return 4;
    case 'HEAD':
      return 5;
    case 'OPTIONS':
      return 6;
    case 'CONNECT':
      return 7;
    case 'TRACE':
      return 8;
    case 'QUERY':
      return 9;
    default:
      return -1;
  }
}

export interface TrieNode {
  segment: string;
  type: NodeType;
  children: Map<string, TrieNode>;
  paramName?: string;
  constraint?: ParamConstraintIR;
  constraintKey?: string;
  constraintValidator?: ParamConstraintValidator;
  handlers: Map<HttpMethod, HandlerEntry>;
  getEntry?: HandlerEntry;
  postEntry?: HandlerEntry;
  wildcardChild?: TrieNode;
  paramChild?: TrieNode;
  constrainedParamChildren?: TrieNode[];
  depthMask?: number;
}

export interface HandlerEntry {
  handler: RouteHandler;
  middleware: Middleware[];
  executor?: (ctx: Context) => Promise<void>;
  directSyncHandler?: RouteHandler;
  autoHead: boolean;
  metadata?: RouteMetadata;
  routeId: number;
  routePattern: string;
  mountPrefix: string | undefined;
  mountOrdinal: number | undefined;
  params?: readonly ParamDescriptorIR[];
  isWildcard?: boolean;
}

export type StaticRouteMap = Map<HttpMethod, Map<string, HandlerEntry>>;

export const NOOP_NEXT = (): Promise<void> => RESOLVED_PROMISE;

export function invokeRouteEntry(
  ctx: Context,
  entry: Pick<HandlerEntry, 'executor' | 'handler' | 'directSyncHandler'>,
  hasOuterNext = true
): Promise<void> {
  if (!hasOuterNext && entry.directSyncHandler !== undefined) {
    return invokeRouteHandler(ctx, entry.directSyncHandler, true, true);
  }
  return entry.executor ? entry.executor(ctx) : Promise.resolve(entry.handler(ctx, NOOP_NEXT));
}

const MULTIPLE_NEXT_MSG = 'next() called multiple times';

export function rejectMultipleNext(): Promise<void> {
  return Promise.reject(new Error(MULTIPLE_NEXT_MSG));
}

function describeThrown(value: unknown): string {
  try {
    return String(value);
  } catch {
    return 'Non-Error value thrown (not convertible to string)';
  }
}

function wrapThrown(value: unknown): Error {
  if (typeof value !== 'object' || value === null) {
    return new Error(describeThrown(value), { cause: value });
  }
  let message: unknown;
  let status: unknown;
  let code: unknown;
  try {
    ({ message, status, code } = value as { message?: unknown; status?: unknown; code?: unknown });
  } catch {
    return new Error(describeThrown(value), { cause: value });
  }
  const error = new Error(typeof message === 'string' ? message : describeThrown(value), {
    cause: value,
  }) as Error & { status?: number; code?: string };
  if (typeof status === 'number') error.status = status;
  if (typeof code === 'string') error.code = code;
  return error;
}

function rejectSyncError(err: unknown): Promise<void> {
  return Promise.reject(err instanceof Error ? err : wrapThrown(err));
}

function settleNonEmptyReturn(ctx: Context, result: unknown, markSync: boolean): Promise<void> {
  if (isThenable(result)) {
    return Promise.resolve(result).then((value) => settleHandlerReturn(ctx, value));
  }
  const settled = settleHandlerReturn(ctx, result);
  if (settled !== undefined) return settled;
  if (markSync) {
    (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  }
  return RESOLVED_PROMISE;
}

function markSettledSync(ctx: Context): Promise<void> {
  (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
  return RESOLVED_PROMISE;
}

export function invokeRouteHandler(
  ctx: Context,
  handler: RouteHandler,
  markSync: boolean,
  skipResetNext = false
): Promise<void> {
  if (!skipResetNext && ctx.setNext) ctx.setNext(NOOP_NEXT);
  try {
    const result = handler(ctx, NOOP_NEXT) as unknown;
    if (result === undefined || result === RESOLVED_PROMISE) {
      return markSync ? markSettledSync(ctx) : RESOLVED_PROMISE;
    }
    return settleNonEmptyReturn(ctx, result, markSync);
  } catch (err) {
    return rejectSyncError(err);
  }
}

export function compileExecutor(
  handler: RouteHandler,
  middleware: Middleware[]
): (ctx: Context) => Promise<void> {
  const len = middleware.length;

  if (len === 0) {
    return (ctx: Context): Promise<void> => invokeRouteHandler(ctx, handler, true);
  }

  if (len === 1) {
    const mw0 = middleware[0];
    if (mw0 !== undefined) {
      return function compiledOneMwExecutor(ctx: Context): Promise<void> {
        let called = false;
        const next0 = (): Promise<void> => {
          if (called) return rejectMultipleNext();
          called = true;
          return invokeRouteHandler(ctx, handler, false);
        };
        ctx.setNext?.(next0);
        let res: unknown;
        try {
          res = mw0(ctx, next0);
        } catch (err) {
          called = true;
          ctx.setNext?.(rejectMultipleNext);
          return rejectSyncError(err);
        }
        if (res === undefined || res === RESOLVED_PROMISE || !isThenable(res)) {
          called = true;
          ctx.setNext?.(rejectMultipleNext);
          return RESOLVED_PROMISE;
        }
        return sealNextAfter(Promise.resolve(res as PromiseLike<void>), ctx, () => {
          called = true;
        });
      };
    }
  }

  if (len === 2) {
    const mw0 = middleware[0];
    const mw1 = middleware[1];
    if (mw0 !== undefined && mw1 !== undefined) {
      return function compiledTwoMwExecutor(ctx: Context): Promise<void> {
        let mask = 0;
        const next1 = (): Promise<void> => {
          if ((mask & 2) !== 0) return rejectMultipleNext();
          mask |= 2;
          return invokeRouteHandler(ctx, handler, false);
        };
        const next0 = (): Promise<void> => {
          if ((mask & 1) !== 0) return rejectMultipleNext();
          mask |= 1;
          ctx.setNext?.(next1);
          let r1: unknown;
          try {
            r1 = mw1(ctx, next1);
          } catch (err) {
            mask |= 2;
            return rejectSyncError(err);
          }
          if (r1 === undefined || r1 === RESOLVED_PROMISE || !isThenable(r1)) {
            mask |= 2;
            return RESOLVED_PROMISE;
          }
          const p1 = Promise.resolve(r1 as PromiseLike<void>);
          return (mask & 2) !== 0
            ? p1
            : p1.then(
                () => {
                  mask |= 2;
                },
                (err: unknown) => {
                  mask |= 2;
                  throw err;
                }
              );
        };
        ctx.setNext?.(next0);
        let r0: unknown;
        try {
          r0 = mw0(ctx, next0);
        } catch (err) {
          mask = 3;
          ctx.setNext?.(rejectMultipleNext);
          return rejectSyncError(err);
        }
        if (r0 === undefined || r0 === RESOLVED_PROMISE || !isThenable(r0)) {
          mask = 3;
          ctx.setNext?.(rejectMultipleNext);
          return RESOLVED_PROMISE;
        }
        return sealNextAfter(Promise.resolve(r0 as PromiseLike<void>), ctx, () => {
          mask = 3;
        });
      };
    }
  }

  const mws = [...middleware];
  return function compiledRouteExecutor(ctx: Context): Promise<void> {
    let idx = 0;
    const runStep = (stepIdx: number): Promise<void> => {
      if (stepIdx >= len) return invokeRouteHandler(ctx, handler, false);
      const mw = mws[stepIdx]!;
      if (ctx.setNext) ctx.setNext(next);
      let res: unknown;
      try {
        res = mw(ctx, next);
      } catch (err) {
        idx = len + 1;
        return rejectSyncError(err);
      }
      if (res === undefined || res === RESOLVED_PROMISE) {
        if (idx === stepIdx) idx = len + 1;
        return RESOLVED_PROMISE;
      }
      if (isThenable(res)) {
        return idx === stepIdx
          ? Promise.resolve(res as PromiseLike<void>).then(() => {
              if (idx === stepIdx) idx = len + 1;
            })
          : Promise.resolve(res as PromiseLike<void>);
      }
      if (idx === stepIdx) idx = len + 1;
      return RESOLVED_PROMISE;
    };
    const next = (): Promise<void> => {
      if (idx >= len) return rejectMultipleNext();
      return runStep(++idx);
    };
    const result = runStep(0);
    if (ctx.setNext === undefined) return result;
    if (result === RESOLVED_PROMISE) {
      ctx.setNext(rejectMultipleNext);
      return result;
    }
    return sealNextAfter(result, ctx);
  };
}

function sealNextAfter(
  pending: Promise<void>,
  ctx: Context,
  onSettled?: () => void
): Promise<void> {
  return pending.then(
    () => {
      onSettled?.();
      ctx.setNext?.(rejectMultipleNext);
    },
    (err: unknown) => {
      onSettled?.();
      ctx.setNext?.(rejectMultipleNext);
      throw err;
    }
  );
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function createNode(
  segment: string,
  type: NodeType = NodeType.STATIC,
  depthMask = -1
): TrieNode {
  return {
    segment,
    type,
    children: new Map(),
    handlers: new Map(),
    depthMask,
  };
}

export function clearNode(node: TrieNode): void {
  node.children.clear();
  node.handlers.clear();
  node.getEntry = undefined;
  node.postEntry = undefined;
  node.paramChild = undefined;
  node.constrainedParamChildren = undefined;
  node.wildcardChild = undefined;
  node.depthMask = -1;
}

export function parseSegments(path: string, caseSensitive = true): ParsedSegment[] {
  const normalized = path.startsWith('/') ? path.slice(1) : path;
  if (normalized === '') return [];

  const parts = normalized.split('/');
  const segments: ParsedSegment[] = [];

  for (const part of parts) {
    if (part.startsWith(':')) {
      const paramName = part.slice(1);
      segments.push({
        segment: part,
        type: NodeType.PARAM,
        paramName,
      });
    } else if (part === '*') {
      segments.push({
        segment: '*',
        type: NodeType.WILDCARD,
      });
      break;
    } else {
      segments.push({
        segment: caseSensitive ? part : part.toLowerCase(),
        type: NodeType.STATIC,
      });
    }
  }

  return segments;
}

export interface ParsedSegment {
  segment: string;
  type: NodeType;
  paramName?: string;
}
