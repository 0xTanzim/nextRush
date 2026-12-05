/**
 * @nextrush/adapter-edge - Context Implementation
 *
 * Edge-specific Context implementation for Cloudflare Workers, Vercel Edge, etc.
 *
 * @remarks
 * Extends the shared {@link WebContextBase} (F-08, ADR-0010), which owns the
 * response-building logic (json/send/html/redirect/set/getResponse and body
 * suppression, composed from {@link WebResponseBuilder}), the lazy `raw`/
 * `signal`/`triggerTimeout`, the streaming methods, and
 * `get`/`next`/`throw`/`assert` — defined once across the Web adapters rather
 * than copy-pasted per runtime. This file supplies only what is genuinely
 * Edge-specific: `cf-connecting-ip`-aware IP resolution, platform bindings
 * (`env`), and `waitUntil`/`executionContext`.
 *
 * @packageDocumentation
 */

import {
  detectEdgeRuntime,
  detectPlatform,
  drainTrackedPromises,
  EMPTY_WAIT_UNTIL_PROMISES,
  getEdgeClientIp,
  resolveGlobalWaitUntilContext,
  trackBackgroundPromise,
  WebContextBase,
  type WebStreamRunners,
} from '@nextrush/runtime';
import type { PlatformId, ProxyTrust } from '@nextrush/types';

/**
 * Edge execution context interface
 *
 * @remarks
 * Provides access to edge-specific features like `waitUntil` and `passThroughOnException`.
 */
export interface EdgeExecutionContext {
  /** Extend request lifetime for async operations */
  waitUntil(promise: Promise<unknown>): void;

  /** Pass through to origin on exception */
  passThroughOnException?(): void;
}

let cachedEdgeStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const EDGE_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> =>
  (cachedEdgeStreams ??= import('@nextrush/stream').then(
    (m) => (cachedEdgeStreams = m as unknown as WebStreamRunners)
  ));
const CACHED_EDGE_RUNTIME = detectEdgeRuntime().runtime;
const CACHED_EDGE_PLATFORM = detectPlatform().platform;

/**
 * Edge Context implementation
 *
 * @remarks
 * Works with any edge runtime that implements the Web Fetch API:
 * - Cloudflare Workers
 * - Vercel Edge Functions
 * - Netlify Edge Functions
 *
 * The response is built internally (via the inherited {@link WebResponseBuilder}
 * composition) and returned via `getResponse()`.
 *
 * @example
 * ```typescript
 * const ctx = new EdgeContext(request);
 * ctx.json({ message: 'Hello from Edge!' });
 * const response = ctx.getResponse();
 * ```
 */
const EDGE_PROD = 1 << 0;
const EDGE_WAIT_WARNED = 1 << 1;
const EDGE_IP_WARNED = 1 << 2;

export class EdgeContext<Env = unknown> extends WebContextBase {
  /** Edge execution context (for waitUntil, etc.) */
  declare readonly executionContext?: EdgeExecutionContext;

  /**
   * Platform bindings passed by the runtime (audit F-03).
   *
   * @remarks
   * On Cloudflare Workers this is the `env` argument of
   * `fetch(request, env, ctx)` — KV, D1, R2, Durable Objects, Queues, secrets.
   * `undefined` on runtimes that do not supply bindings (e.g. Vercel Edge).
   */
  declare readonly env?: Env;

  /** Packed dev-mode and once-per-context warning flags (`EDGE_PROD`, `EDGE_WAIT_WARNED`, `EDGE_IP_WARNED`). */
  declare private _edgeFlags: number;
  /** Whether the caller opted into trusting proxy headers for IP resolution. */
  declare private readonly _proxy: ProxyTrust;
  declare private _trackedPromises?: Promise<unknown>[];

  constructor(
    request: Request,
    executionContext?: EdgeExecutionContext,
    proxy: ProxyTrust = false,
    env?: Env,
    isProduction = true,
    platform?: PlatformId
  ) {
    if (Array.isArray(proxy)) {
      throw new Error(
        "proxy: ['<cidr>', ...] is not supported on the Edge adapter — there is no socket peer " +
          'address to validate the trusted-peer list against. Use `proxy: <hopCount>` instead ' +
          '(e.g. `proxy: 1` for one trusted reverse proxy such as Cloudflare).'
      );
    }
    const ip: string | (() => string) = proxy !== false ? () => getEdgeClientIp(request, proxy) : '';

    super(request, ip, CACHED_EDGE_RUNTIME, EDGE_STREAMS, platform ?? CACHED_EDGE_PLATFORM);

    this.executionContext = executionContext;
    this.env = env;
    this._edgeFlags = isProduction ? EDGE_PROD : 0;
    this._proxy = proxy;
    this._trackedPromises = undefined;
  }

  /**
   * The resolved client IP.
   *
   * @remarks
   * `''` when `trustProxy` is `false` (the default) — Edge has no socket to
   * fall back to, unlike Node. Outside production, the first read of this
   * getter in that state warns once per context (P2-3): a silent empty
   * string is indistinguishable from "resolution ran and found nothing,"
   * which silently degrades IP-keyed middleware (rate limiting, audit
   * logging) with no signal that `trustProxy` is the fix.
   */
  override get ip(): string {
    const value = super.ip;
    if (
      value === '' &&
      this._proxy === false &&
      (this._edgeFlags & (EDGE_PROD | EDGE_IP_WARNED)) === 0
    ) {
      this._edgeFlags |= EDGE_IP_WARNED;
      console.warn(
        '[nextrush/edge] ctx.ip is an empty string because proxy is false (the default) — ' +
          'Edge has no socket to fall back to, so no proxy headers means no IP. If this app runs ' +
          'behind a trusted proxy (e.g. Cloudflare, which sets cf-connecting-ip), pass ' +
          "{ proxy: 1 } to createApp() to resolve it from headers. (This message appears in " +
          'development only.)'
      );
    }
    return value;
  }

  /**
   * Extend request lifetime for async operations
   *
   * @remarks
   * Use this for fire-and-forget operations that should complete
   * after the response is sent (logging, analytics, etc.)
   *
   * Checks direct host execution context (Cloudflare Workers, Vercel Edge context argument),
   * global request context symbols (Vercel / Next.js), and falls back to safe error handling
   * and tracked promise retention.
   */
  waitUntil(promise: Promise<unknown>): void {
    if (this.executionContext && typeof this.executionContext.waitUntil === 'function') {
      this.executionContext.waitUntil(promise);
      return;
    }

    const globalContext = resolveGlobalWaitUntilContext();
    if (globalContext && typeof globalContext.waitUntil === 'function') {
      globalContext.waitUntil(promise);
      return;
    }

    const isProd = (this._edgeFlags & EDGE_PROD) !== 0;
    if (!isProd && (this._edgeFlags & EDGE_WAIT_WARNED) === 0) {
      this._edgeFlags |= EDGE_WAIT_WARNED;
      console.warn(
        '[nextrush/edge] ctx.waitUntil() was called, but the host environment provided no execution context. ' +
          'On Cloudflare Workers ensure `ctx` was passed to fetch(); on Vercel Edge ensure the context parameter was received. ' +
          '(This message appears in development only.)'
      );
    }

    this._trackedPromises = trackBackgroundPromise(
      this._trackedPromises,
      promise,
      isProd,
      'edge'
    );
  }

  /**
   * Pending background tasks tracked when host lacks native execution context.
   */
  get pendingWaitUntils(): readonly Promise<unknown>[] {
    return this._trackedPromises ?? EMPTY_WAIT_UNTIL_PROMISES;
  }

  drainWaitUntil(): Promise<void> {
    return drainTrackedPromises(this._trackedPromises);
  }
}

export function createEdgeContext<Env = unknown>(
  request: Request,
  executionContext?: EdgeExecutionContext,
  proxy: ProxyTrust = false,
  env?: Env,
  isProduction = true,
  platform?: PlatformId
): EdgeContext<Env> {
  return new EdgeContext<Env>(request, executionContext, proxy, env, isProduction, platform);
}
