import { NextRushError } from '@nextrush/errors';
import {
  detectEdgeRuntime,
  detectPlatform,
  drainTrackedPromises,
  EMPTY_WAIT_UNTIL_PROMISES,
  getEdgeClientIp,
  isValidClientIp,
  resolveClientIp,
  resolveGlobalWaitUntilContext,
  trackBackgroundPromise,
  WebContextBase,
  type WebStreamRunners,
} from '@nextrush/runtime';
import type { PlatformId, ProxyTrust } from '@nextrush/types';

export interface EdgeExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

let cachedEdgeStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const EDGE_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> =>
  (cachedEdgeStreams ??= import('@nextrush/stream').then(
    (m) => (cachedEdgeStreams = m as unknown as WebStreamRunners)
  ));
const CACHED_EDGE_RUNTIME = detectEdgeRuntime().runtime;
const CACHED_EDGE_PLATFORM = detectPlatform().platform;

const EDGE_PROD = 1 << 0;
const EDGE_WAIT_WARNED = 1 << 1;
const EDGE_IP_WARNED = 1 << 2;

function selectEdgeIp(
  request: Request,
  proxy: ProxyTrust,
  platformPeerIp: string | undefined
): string | (() => string) {
  const peer = isValidClientIp(platformPeerIp);
  if (peer === undefined) {
    return proxy !== false ? () => getEdgeClientIp(request, proxy) : '';
  }
  if (proxy === false) return peer;
  return () =>
    resolveClientIp((name) => request.headers.get(name) ?? undefined, {
      trust: proxy,
      directIp: peer,
      cloudflare: false,
    });
}

export class EdgeContext<Env = unknown> extends WebContextBase {
  declare readonly executionContext?: EdgeExecutionContext;
  declare readonly env?: Env;
  declare private _edgeFlags: number;
  declare private readonly _proxy: ProxyTrust;
  declare private _trackedPromises?: Promise<unknown>[];

  constructor(
    request: Request,
    executionContext?: EdgeExecutionContext,
    proxy: ProxyTrust = false,
    env?: Env,
    isProduction = true,
    platform?: PlatformId,
    platformPeerIp?: string,
    maxBodySize?: number
  ) {
    if (Array.isArray(proxy)) {
      throw new NextRushError(
        "proxy: ['<cidr>', ...] is not supported on the Edge adapter — there is no socket peer " +
          'address to validate the trusted-peer list against. Use `proxy: <hopCount>` instead ' +
          '(e.g. `proxy: 1` for one trusted reverse proxy such as Cloudflare).',
        { code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 }
      );
    }
    const ip: string | (() => string) = selectEdgeIp(request, proxy, platformPeerIp);

    super(
      request,
      ip,
      CACHED_EDGE_RUNTIME,
      EDGE_STREAMS,
      platform ?? CACHED_EDGE_PLATFORM,
      maxBodySize
    );

    this.executionContext = executionContext;
    this.env = env;
    this._edgeFlags = isProduction ? EDGE_PROD : 0;
    this._proxy = proxy;
    this._trackedPromises = undefined;
  }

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
  platform?: PlatformId,
  platformPeerIp?: string,
  maxBodySize?: number
): EdgeContext<Env> {
  return new EdgeContext<Env>(
    request,
    executionContext,
    proxy,
    env,
    isProduction,
    platform,
    platformPeerIp,
    maxBodySize
  );
}
