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
const EDGE_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> => {
  if (cachedEdgeStreams !== undefined) return cachedEdgeStreams;
  const current = import('@nextrush/stream').then(
    (m) => {
      const runners = m as unknown as WebStreamRunners;
      if (cachedEdgeStreams === current) cachedEdgeStreams = runners;
      return runners;
    },
    (err: unknown) => {
      if (cachedEdgeStreams === current) cachedEdgeStreams = undefined;
      throw err;
    }
  );
  cachedEdgeStreams = current;
  return current;
};
const CACHED_EDGE_RUNTIME = detectEdgeRuntime().runtime;
const CACHED_EDGE_PLATFORM = detectPlatform().platform;

let edgeWaitWarned = false;
let edgeIpWarned = false;

/** @internal */
export function _resetEdgeWarningsForTesting(): void {
  edgeWaitWarned = false;
  edgeIpWarned = false;
}

/** @internal */
export function assertEdgeProxySupported(proxy: ProxyTrust): void {
  if (Array.isArray(proxy)) {
    throw new NextRushError(
      "proxy: ['<cidr>', ...] is not supported on the Edge adapter — there is no socket peer " +
        'address to validate the trusted-peer list against. Use `proxy: <hopCount>` instead ' +
        '(e.g. `proxy: 1` for one trusted reverse proxy such as Cloudflare).',
      { code: 'EDGE_PROXY_CIDR_UNSUPPORTED', status: 500 }
    );
  }
}

export class EdgeContext<Env = unknown> extends WebContextBase {
  declare readonly executionContext?: EdgeExecutionContext;
  declare readonly env?: Env;
  declare private readonly _isProduction: boolean;
  declare private readonly _proxy: ProxyTrust;
  declare private readonly _cloudflare: boolean;
  declare private readonly _requirePlatformPeerIp: boolean;
  declare private _trackedPromises?: Promise<unknown>[];

  constructor(
    request: Request,
    executionContext?: EdgeExecutionContext,
    proxy: ProxyTrust = false,
    env?: Env,
    isProduction = true,
    platform?: PlatformId,
    platformPeerIp?: string,
    maxBodySize?: number,
    cloudflare?: boolean,
    requirePlatformPeerIp?: boolean
  ) {
    assertEdgeProxySupported(proxy);
    const resolvedPlatform = platform ?? CACHED_EDGE_PLATFORM;

    super(
      request,
      platformPeerIp,
      CACHED_EDGE_RUNTIME,
      EDGE_STREAMS,
      resolvedPlatform,
      maxBodySize
    );

    this.executionContext = executionContext;
    this.env = env;
    this._isProduction = isProduction;
    this._proxy = proxy;
    this._cloudflare =
      // capability-exempt: cf-connecting-ip header is authoritative only on Cloudflare Workers
      cloudflare ?? resolvedPlatform === 'cloudflare-workers';
    this._requirePlatformPeerIp = requirePlatformPeerIp === true;
    this._trackedPromises = undefined;
  }

  override get ip(): string {
    const cached = this._getCachedIp();
    if (cached !== undefined) return cached;

    const rawPeer = this._ipSource as string | undefined;
    const peer =
      rawPeer !== undefined && rawPeer !== '' ? isValidClientIp(rawPeer) : undefined;
    const proxy = this._proxy;
    let value: string;
    if (peer === undefined) {
      if (proxy === false || this._requirePlatformPeerIp) {
        value = '';
      } else if (this._cloudflare) {
        value = getEdgeClientIp(this._req, proxy);
      } else {
        const headers = this._req.headers;
        value = resolveClientIp((name) => headers.get(name) ?? undefined, {
          trust: proxy,
          directIp: '',
          cloudflare: false,
        });
      }
    } else if (proxy === false) {
      value = peer;
    } else {
      const headers = this._req.headers;
      value = resolveClientIp((name) => headers.get(name) ?? undefined, {
        trust: proxy,
        directIp: peer,
        cloudflare: false,
      });
    }

    if (value === '' && proxy === false && !this._isProduction && !edgeIpWarned) {
      edgeIpWarned = true;
      console.warn(
        '[nextrush/edge] ctx.ip is an empty string because proxy is false (the default) — ' +
          'Edge has no socket to fall back to, so no proxy headers means no IP. If this app runs ' +
          'behind a trusted proxy (e.g. Cloudflare, which sets cf-connecting-ip), pass ' +
          "{ proxy: 1 } to createApp() to resolve it from headers. (This message appears in " +
          'development only.)'
      );
    }
    return this._setCachedIp(value);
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

    const isProd = this._isProduction;
    if (!isProd && !edgeWaitWarned) {
      edgeWaitWarned = true;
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
  maxBodySize?: number,
  cloudflare?: boolean,
  requirePlatformPeerIp?: boolean
): EdgeContext<Env> {
  return new EdgeContext<Env>(
    request,
    executionContext,
    proxy,
    env,
    isProduction,
    platform,
    platformPeerIp,
    maxBodySize,
    cloudflare,
    requirePlatformPeerIp
  );
}
