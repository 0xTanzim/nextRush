/**
 * @nextrush/router - Segment Trie Node
 *
 * Internal segment trie implementation for high-performance route matching.
 * Segments are split by `/` and matched one trie level per segment for O(k)
 * lookups where k is path length.
 *
 * @packageDocumentation
 * @internal
 */

import type { Context, HttpMethod, Middleware, RouteHandler, RouteMetadata } from '@nextrush/types';
import { DISPATCH_SETTLED_SYNC, RESOLVED_PROMISE, type DispatchMarkerCarrier } from '@nextrush/types';
import { settleHandlerReturn } from './settle';

/**
 * Node type constants (Smi-safe plain object instead of `const enum` for portable bundling).
 */
export const NodeType = {
  /** Static path segment: /users */
  STATIC: 0,
  /** Named parameter: /:id */
  PARAM: 1,
  /** Wildcard: /* */
  WILDCARD: 2,
} as const;

/** Node type numeric union. */
export type NodeType = (typeof NodeType)[keyof typeof NodeType];

export const BIT_WILDCARD = 1 << 28;
export const BIT_DEEP = 1 << 29;

const OTHER_METHODS = ['PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE'];

export function methodToId(method: string): number {
  if (method === 'GET') return 0;
  if (method === 'POST') return 1;
  const idx = OTHER_METHODS.indexOf(method);
  return idx < 0 ? -1 : idx + 2;
}

/**
 * Segment trie node
 */
export interface TrieNode {
  /** Path segment for this node */
  segment: string;
  /** Node type */
  type: NodeType;
  /** Static child nodes keyed by whole path segment (e.g. `users`), not the first character */
  children: Map<string, TrieNode>;
  /** Parameter name if this is a param node */
  paramName?: string;
  /** Handlers keyed by HTTP method */
  handlers: Map<HttpMethod, HandlerEntry>;
  /** Direct monomorphic GET slot avoiding Map lookup on the 90% route path. */
  getEntry?: HandlerEntry;
  /** Direct monomorphic POST slot avoiding Map lookup on POST param/trie routes. */
  postEntry?: HandlerEntry;
  /** Wildcard child if any */
  wildcardChild?: TrieNode;
  /** Parameter child if any */
  paramChild?: TrieNode;
  /** Subtree remaining-depth bitmask (bits 0..27 exact, BIT_WILDCARD, BIT_DEEP). -1 disables pruning. */
  depthMask?: number;
}

/**
 * Handler entry with middleware and pre-compiled executor
 */
export interface HandlerEntry {
  handler: RouteHandler;
  middleware: Middleware[];
  /** Pre-compiled executor for fast dispatch (no closure per request) */
  executor?: (ctx: Context) => Promise<void>;
  /** Direct zero-middleware route executor skipping `setNext` when no downstream next exists (`@internal`). */
  directSyncHandler?: RouteHandler;
  /**
   * `true` only for a `HEAD` entry derived from a `GET` registration
   * (RFC 9110 §9.3.2). A derived entry is replaced by an explicit `HEAD`
   * registration instead of reporting a route conflict, is absent from
   * `getRoutes()`, and is skipped when copying routes into a parent router —
   * which re-derives it from the `GET` it copies.
   */
  autoHead: boolean;
  /**
   * Merged route metadata (from `validate()`, `endpoint()`, etc.), retained on
   * the entry so a parent router's `copyRoutes()` can re-emit it when this
   * route is copied by `mount()`. Registration-time state only — request
   * dispatch never reads it. `undefined` for metadata-free routes.
   */
  metadata?: RouteMetadata;
}

/**
 * Method-nested static-route fast-path map (HP-9): the OUTER map selects an
 * inner map by HTTP method, the INNER map probes by the trailing-slash-
 * normalized path. This replaces the former `Map<"METHOD path", HandlerEntry>`
 * so a static lookup no longer builds a `` `${method} ${path}` `` key string per
 * request — it selects the inner map by `method` and probes by the raw path.
 */
export type StaticRouteMap = Map<HttpMethod, Map<string, HandlerEntry>>;

/**
 * No-op next function - reusable, zero allocation
 * Reuses the canonical resolved Promise from @nextrush/types to avoid per-call allocation
 * @internal
 */
export const NOOP_NEXT = (): Promise<void> => RESOLVED_PROMISE;

/** Invoke a matched route's compiled executor or raw handler. */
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

function rejectMultipleNext(): Promise<void> {
  return Promise.reject(new Error(MULTIPLE_NEXT_MSG));
}

function rejectSyncError(err: unknown): Promise<void> {
  return Promise.reject(err instanceof Error ? err : new Error(String(err)));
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

function invokeRouteHandler(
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

/**
 * Compile an executor for a route handler with middleware
 * This creates the executor ONCE at registration time, not per-request
 * @internal
 */
export function compileExecutor(
  handler: RouteHandler,
  middleware: Middleware[]
): (ctx: Context) => Promise<void> {
  const len = middleware.length;

  // FAST PATH: No middleware — direct handler call, no extra async frame (NF-1).
  if (len === 0) {
    return (ctx: Context): Promise<void> => invokeRouteHandler(ctx, handler, true);
  }

  // Flat single-cursor executor for len >= 1 (one closure per request instead of N+1 closures).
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
    return runStep(0);
  };
}

/** A Promise or a non-Promise thenable — both must be awaited before settlement. */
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

/**
 * Reset a trie node to its empty state — clears children/handlers and drops the
 * param/wildcard branches. Used by `Router.reset()` for test isolation and
 * hot-reload re-registration.
 */
export function clearNode(node: TrieNode): void {
  node.children.clear();
  node.handlers.clear();
  node.getEntry = undefined;
  node.postEntry = undefined;
  node.paramChild = undefined;
  node.wildcardChild = undefined;
  node.depthMask = -1;
}

/**
 * Parse path segments
 * Splits path into segments and identifies param/wildcard types
 *
 * @param path - Route path to parse
 * @param caseSensitive - If false, lowercase static segments for case-insensitive matching
 */
export function parseSegments(path: string, caseSensitive = true): ParsedSegment[] {
  const normalized = path.startsWith('/') ? path.slice(1) : path;
  if (normalized === '') return [];

  const parts = normalized.split('/');
  const segments: ParsedSegment[] = [];

  for (const part of parts) {
    if (part.startsWith(':')) {
      // Preserve the original parameter name case
      const paramName = part.slice(1);
      segments.push({
        segment: part, // Preserve original case — param nodes match any segment
        type: NodeType.PARAM,
        paramName, // Keep original case
      });
    } else if (part === '*') {
      segments.push({
        segment: '*',
        type: NodeType.WILDCARD,
      });
      break; // Wildcard must be last
    } else {
      segments.push({
        segment: caseSensitive ? part : part.toLowerCase(),
        type: NodeType.STATIC,
      });
    }
  }

  return segments;
}

/**
 * Parsed segment structure
 */
export interface ParsedSegment {
  segment: string;
  type: NodeType;
  paramName?: string;
}
