/**
 * @nextrush/runtime - Universal Web Context Implementation (RFC-052)
 *
 * Universal Web Context supporting zero-boilerplate exports (`export default app;`)
 * across Cloudflare Workers, Vercel Edge, Bun, Deno, and standard 1-arg fetch.
 *
 * @remarks
 * Extends {@link WebContextBase} (F-08, ADR-0010), composing the shared WebResponseBuilder
 * state machine, lazy `raw`/`signal`/`query`, streaming methods, and `RequestInputs`.
 *
 * Employs RFC-044 getter override for `ctx.ip` to eliminate per-request closure
 * allocations on the hot path, and provides robust `waitUntil` delegation with
 * unhandled rejection protection and deterministic promise tracking.
 *
 * @packageDocumentation
 */

import type { PlatformId, ProxyTrust } from '@nextrush/types';
import { detectPlatform, getRuntime } from './detection';
import { getClientIp, getEdgeClientIp } from './headers';
import { WebContextBase, type WebStreamRunners } from './web-context-base';

/**
 * Host execution context interface (e.g. Cloudflare Workers, Vercel Edge).
 */
export interface UniversalExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
  [key: string]: unknown;
}

/**
 * Structural interface for Bun's Server instance.
 */
export interface BunServerLike {
  requestIP(request: Request): { address?: string } | null;
  [key: string]: unknown;
}

/**
 * Structural interface for Deno's ServeHandlerInfo.
 */
export interface DenoServeHandlerInfoLike {
  remoteAddr?: { hostname?: string; [key: string]: unknown };
  [key: string]: unknown;
}

/**
 * Internal IP resolution mode for monomorphic dispatch (plain Smi constants; zero const-enum).
 */
const IP_MODE_NONE = 0;
const IP_MODE_BUN = 1;
const IP_MODE_DENO = 2;
const IP_MODE_EDGE_HEADERS = 3;
const IP_MODE_STANDARD_HEADERS = 4;

/**
 * Options for configuring {@link UniversalWebContext}.
 */
export interface UniversalContextOptions {
  /** Proxy trust specification for client IP resolution (default: false). */
  proxy?: ProxyTrust;
  /** Whether the runtime environment is production (default: true). */
  isProduction?: boolean;
  /** Explicit deployment platform override. */
  platform?: PlatformId;
  /** Concrete stream runners for ctx.stream(), ctx.sse(), ctx.ndjson(). */
  streamRunners?: WebStreamRunners;
}

/** Shared empty promises array avoiding allocations when no tasks are tracked. */
const EMPTY_PROMISES: readonly Promise<unknown>[] = Object.freeze([]);

/** Shared resolved void promise avoiding allocations on fallback stream runner calls. */
const RESOLVED_VOID: Promise<void> = Promise.resolve();

const UFLAG_IS_PRODUCTION = 1 << 0;
const UFLAG_WAIT_UNTIL_WARNED = 1 << 1;
const UFLAG_IP_WARNED = 1 << 2;
const UFLAG_IP_MODE_SHIFT = 3;

/**
 * Shared default stream runners stub (zero allocations). */
const DEFAULT_STREAM_RUNNERS: WebStreamRunners = Object.freeze({
  runTextStream: () => RESOLVED_VOID,
  runSSEStream: () => RESOLVED_VOID,
  runNDJSONStream: () => RESOLVED_VOID,
});

/**
 * Universal Web Context supporting 5-signature runtime invocation normalization.
 *
 * @typeParam Env - Type of platform environment bindings (e.g. Cloudflare Workers KV/D1).
 */
export class UniversalWebContext<Env = unknown> extends WebContextBase {
  /** Platform bindings passed by the runtime (e.g. Cloudflare Workers KV, D1, secrets). */
  declare readonly env?: Env;

  /** Host execution context (for waitUntil, passThroughOnException). */
  declare readonly executionContext?: UniversalExecutionContext;

  declare private readonly _proxy: ProxyTrust;
  declare private readonly _server?: BunServerLike;
  declare private readonly _info?: DenoServeHandlerInfoLike;

  declare private _resolvedIp?: string;
  declare private _uFlags: number;
  declare private _trackedPromises?: Promise<unknown>[];

  constructor(
    request: Request,
    envOrServerOrInfoOrCtx?: unknown,
    executionCtx?: unknown,
    options?: UniversalContextOptions
  ) {
    const proxy = options?.proxy ?? false;
    let env: Env | undefined;
    let executionContext: UniversalExecutionContext | undefined;
    let server: BunServerLike | undefined;
    let info: DenoServeHandlerInfoLike | undefined;
    let ipMode: number = IP_MODE_NONE;

    // Disambiguate the 5 invocation shapes in O(1)
    if (executionCtx !== undefined) {
      // Shape 1: 3-argument invocation (Cloudflare Workers: req, env, ctx)
      env = envOrServerOrInfoOrCtx as Env;
      if (executionCtx !== null && typeof executionCtx === 'object') {
        executionContext = executionCtx as UniversalExecutionContext;
      }
      ipMode = proxy === false ? IP_MODE_NONE : IP_MODE_EDGE_HEADERS;
    } else if (
      envOrServerOrInfoOrCtx !== undefined &&
      envOrServerOrInfoOrCtx !== null &&
      typeof envOrServerOrInfoOrCtx === 'object'
    ) {
      // Shape 2: Vercel Edge / ExecutionContext (req, ctx)
      if (typeof (envOrServerOrInfoOrCtx as { waitUntil?: unknown }).waitUntil === 'function') {
        executionContext = envOrServerOrInfoOrCtx as UniversalExecutionContext;
        ipMode = proxy === false ? IP_MODE_NONE : IP_MODE_EDGE_HEADERS;
      }
      // Shape 3: Bun Server (req, server)
      else if (typeof (envOrServerOrInfoOrCtx as { requestIP?: unknown }).requestIP === 'function') {
        server = envOrServerOrInfoOrCtx as BunServerLike;
        ipMode = IP_MODE_BUN;
      }
      // Shape 4: Deno ServeHandlerInfo (req, info)
      else if (
        'remoteAddr' in envOrServerOrInfoOrCtx &&
        typeof (envOrServerOrInfoOrCtx as { remoteAddr?: unknown }).remoteAddr === 'object'
      ) {
        info = envOrServerOrInfoOrCtx as DenoServeHandlerInfoLike;
        ipMode = IP_MODE_DENO;
      }
      // Shape 4-alt: Cloudflare Workers bindings without 3rd ctx argument (req, env)
      else {
        env = envOrServerOrInfoOrCtx as Env;
        ipMode = proxy === false ? IP_MODE_NONE : IP_MODE_EDGE_HEADERS;
      }
    } else {
      // Shape 5: 1-argument invocation (Standard Web fetch / Node 22+ / Unit tests)
      ipMode = proxy === false ? IP_MODE_NONE : IP_MODE_STANDARD_HEADERS;
    }

    // Validate CIDR proxy trust on edge runtimes lacking socket peer address
    if (ipMode === IP_MODE_EDGE_HEADERS && Array.isArray(proxy)) {
      throw new Error(
        "proxy: ['<cidr>', ...] is not supported on edge runtimes without a socket peer address. " +
          'Use proxy: <hopCount> instead (e.g. proxy: 1 for Cloudflare).'
      );
    }

    const runtime = getRuntime();
    const resolvedPlatform = options?.platform ?? detectPlatform().platform;
    const streamRunners = options?.streamRunners ?? DEFAULT_STREAM_RUNNERS;

    // RFC-044: Pass empty string to super; client IP is resolved on-demand in the getter below
    super(request, '', runtime, streamRunners, resolvedPlatform);

    // Monomorphic property assignments
    this.env = env;
    this.executionContext = executionContext;
    this._proxy = proxy;
    this._server = server;
    this._info = info;
    this._resolvedIp = undefined;
    this._uFlags = (options?.isProduction ?? true ? UFLAG_IS_PRODUCTION : 0) | (ipMode << UFLAG_IP_MODE_SHIFT);
    this._trackedPromises = undefined;
  }

  /**
   * The resolved client IP address.
   *
   * @remarks
   * RFC-044 / HP-1: Resolved lazily upon first read and memoized.
   * If this property is never accessed by a route handler, platform APIs
   * (`server.requestIP()`, `info.remoteAddr`) are never called, and zero
   * closure allocations occur.
   */
  override get ip(): string {
    if (this._resolvedIp !== undefined) {
      return this._resolvedIp;
    }
    return (this._resolvedIp = this._computeClientIp());
  }

  private _computeClientIp(): string {
    switch (this._uFlags >>> UFLAG_IP_MODE_SHIFT) {
      case IP_MODE_NONE: {
        if ((this._uFlags & (UFLAG_IS_PRODUCTION | UFLAG_IP_WARNED)) === 0) {
          this._uFlags |= UFLAG_IP_WARNED;
          console.warn(
            '[nextrush/universal] ctx.ip is an empty string because proxy is false (the default) ' +
              'on an environment without socket peer fallback. If this application is deployed ' +
              'behind a reverse proxy or Cloudflare, configure { proxy: 1 } to enable header resolution.'
          );
        }
        return '';
      }
      case IP_MODE_BUN: {
        const direct = this._server?.requestIP(this._req)?.address ?? '';
        return this._proxy === false ? direct : getClientIp(this._req, direct, this._proxy);
      }
      case IP_MODE_DENO: {
        const direct = this._info?.remoteAddr?.hostname ?? '';
        return this._proxy === false ? direct : getClientIp(this._req, direct, this._proxy);
      }
      case IP_MODE_EDGE_HEADERS: {
        return getEdgeClientIp(this._req, this._proxy);
      }
      case IP_MODE_STANDARD_HEADERS:
      default: {
        return getClientIp(this._req, '', this._proxy);
      }
    }
  }

  /**
   * Extend request lifetime for async background operations (logging, analytics, cache).
   *
   * @remarks
   * When running on Cloudflare Workers or Vercel Edge, delegates directly to
   * `this.executionContext.waitUntil(promise)`.
   *
   * When running on hosts without native execution context support (Bun, Deno, Node 22+),
   * NextRush catches unhandled rejections to prevent process crashes, issues a one-time
   * warning in development, and tracks the promise in {@link pendingWaitUntils} so test
   * suites and shutdown hooks can deterministically await settlement via {@link drainWaitUntil}.
   */
  waitUntil(promise: Promise<unknown>): void {
    // 1. Direct host execution context (Cloudflare Workers, Vercel Edge 2nd arg)
    if (this.executionContext && typeof this.executionContext.waitUntil === 'function') {
      this.executionContext.waitUntil(promise);
      return;
    }

    // 2. Vercel / Next.js global request context symbols
    type GlobalRequestContextStore = Record<
      symbol,
      { get?: () => { waitUntil?: (p: Promise<unknown>) => void } }
    >;
    const globalContext =
      (globalThis as unknown as GlobalRequestContextStore)[
        Symbol.for('@vercel/request-context')
      ]?.get?.() ??
      (globalThis as unknown as GlobalRequestContextStore)[
        Symbol.for('@next/request-context')
      ]?.get?.();

    if (globalContext && typeof globalContext.waitUntil === 'function') {
      globalContext.waitUntil(promise);
      return;
    }

    if ((this._uFlags & (UFLAG_IS_PRODUCTION | UFLAG_WAIT_UNTIL_WARNED)) === 0) {
      this._uFlags |= UFLAG_WAIT_UNTIL_WARNED;
      console.warn(
        '[nextrush/universal] ctx.waitUntil() was called, but the host environment provided no execution context.'
      );
    }

    // Shield against unhandled promise rejection crashing the runtime
    promise.catch((err: unknown) => {
      if ((this._uFlags & UFLAG_IS_PRODUCTION) === 0) {
        console.error(
          '[nextrush/universal] Unhandled rejection in ctx.waitUntil() background task:',
          err
        );
      }
    });

    // Track promise for deterministic lifecycle drain and testing
    (this._trackedPromises ??= []).push(promise);
  }

  /**
   * Pending background tasks tracked when host lacks native execution context.
   */
  get pendingWaitUntils(): readonly Promise<unknown>[] {
    return this._trackedPromises ?? EMPTY_PROMISES;
  }

  /**
   * Await settlement of all tracked background tasks.
   */
  async drainWaitUntil(): Promise<void> {
    if (this._trackedPromises && this._trackedPromises.length > 0) {
      await Promise.allSettled(this._trackedPromises);
    }
  }
}

/**
 * Factory helper for constructing {@link UniversalWebContext}.
 */
export function createUniversalWebContext<Env = unknown>(
  request: Request,
  envOrServerOrInfoOrCtx?: unknown,
  executionCtx?: unknown,
  options?: UniversalContextOptions
): UniversalWebContext<Env> {
  return new UniversalWebContext<Env>(request, envOrServerOrInfoOrCtx, executionCtx, options);
}
