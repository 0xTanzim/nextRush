import { getClientIp, getRuntime } from '@nextrush/runtime/core';
import { SlimWebContext } from '@nextrush/runtime/web';
import type { ProxyTrust } from '@nextrush/types';

interface DenoConnInfo {
  remoteAddr?: { hostname: string };
}
type DenoIpState = [proxy: ProxyTrust, connInfo: DenoConnInfo];

const IS_DENO = typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined';

export class DenoContext extends SlimWebContext {
  constructor(
    request: Request,
    connInfo?: DenoConnInfo,
    proxy: ProxyTrust = false,
    maxBodySize?: number,
    trustedContentLength?: boolean
  ) {
    const ip: unknown =
      connInfo !== undefined
        ? proxy === false
          ? connInfo
          : [proxy, connInfo]
        : proxy === false
          ? ''
          : () => getClientIp(request, '', proxy);

    super(
      request,
      ip,
      IS_DENO ? 'deno' : getRuntime(),
      undefined,
      maxBodySize,
      undefined,
      undefined,
      trustedContentLength
    );
  }

  override get ip(): string {
    const cached = this._getCachedIp();
    if (cached !== undefined) return cached;
    const src = this._ipSource;
    if (typeof src === 'string') return this._setCachedIp(src);
    if (typeof src === 'function') return this._setCachedIp((src as () => string)());
    if (Array.isArray(src)) {
      const tuple = src as unknown as DenoIpState;
      const direct = tuple[1].remoteAddr?.hostname ?? '';
      return this._setCachedIp(
        tuple[0] === false ? direct : getClientIp(this._req, direct, tuple[0])
      );
    }
    return this._setCachedIp((src as DenoConnInfo).remoteAddr?.hostname ?? '');
  }
}

export function createDenoContext(
  request: Request,
  connInfo?: { remoteAddr?: { hostname: string } },
  proxy: ProxyTrust = false,
  maxBodySize?: number,
  trustedContentLength?: boolean
): DenoContext {
  return new DenoContext(request, connInfo, proxy, maxBodySize, trustedContentLength);
}
