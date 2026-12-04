/**
 * @nextrush/adapter-bun - Context Implementation
 *
 * Bun-specific Context implementation using Web Request/Response APIs.
 *
 * @remarks
 * Extends the shared {@link WebContextBase} (F-08, ADR-0010), which owns the
 * response-building logic (json/send/html/redirect/set/getResponse and body
 * suppression, composed from {@link WebResponseBuilder}), the lazy `raw`/
 * `signal`/`triggerTimeout`, the streaming methods, and
 * `get`/`next`/`throw`/`assert` — defined once across the Web adapters rather
 * than copy-pasted per runtime. This file supplies only what is genuinely
 * Bun-specific: resolving `ip` from `server.requestIP()`.
 *
 * @packageDocumentation
 */

import { getClientIp, getRuntime, WebContextBase } from '@nextrush/runtime';
import type { ProxyTrust } from '@nextrush/types';

/**
 * Bun Context implementation
 *
 * @remarks
 * Uses Bun's native Web Request/Response APIs for optimal performance.
 * The response is built internally (via the inherited {@link WebResponseBuilder}
 * composition) and returned via `getResponse()`.
 *
 * @example
 * ```typescript
 * const ctx = new BunContext(request);
 * ctx.json({ message: 'Hello from Bun!' });
 * const response = ctx.getResponse();
 * ```
 */
const BUN_STREAMS = () => import('@nextrush/stream');

export type BunIpState = [proxy: ProxyTrust, server: ReturnType<typeof Bun.serve>];

const IS_BUN = typeof Bun !== 'undefined';

export class BunContext extends WebContextBase {
  constructor(
    request: Request,
    clientIp?: string | (() => string),
    proxy: ProxyTrust = false,
    server?: ReturnType<typeof Bun.serve>,
    ipState?: BunIpState
  ) {
    const direct = clientIp ?? '';
    const ip: unknown =
      ipState ??
      (clientIp === undefined && server !== undefined
        ? [proxy, server]
        : proxy === false
          ? direct
          : () => getClientIp(request, typeof direct === 'string' ? direct : direct(), proxy));

    // WHY: Inline runtime literal when executing under native Bun avoids a cross-package call per request.
    super(request, ip, IS_BUN ? 'bun' : getRuntime(), BUN_STREAMS);
  }

  override get ip(): string {
    const cached = this._getCachedIp();
    if (cached !== undefined) return cached;
    const src = this._ipSource;
    if (Array.isArray(src)) {
      const tuple = src as unknown as BunIpState;
      const direct = tuple[1].requestIP(this._req)?.address ?? '';
      return this._setCachedIp(
        tuple[0] === false ? direct : getClientIp(this._req, direct, tuple[0])
      );
    }
    return this._setCachedIp(typeof src === 'string' ? src : (src as () => string)());
  }

  protected override _setFastBatch(
    cold: unknown[],
    names: readonly string[],
    values: readonly string[],
    mask: number,
    tpl: unknown
  ): void {
    if (tpl instanceof Headers) {
      const prev = cold[13] as Headers | undefined;
      if (prev === undefined) {
        cold[13] = new Headers(tpl);
        return;
      }
      const cloned = new Headers(tpl);
      prev.forEach((v, k) => {
        if (!cloned.has(k)) cloned.set(k, v);
      });
      cold[13] = cloned;
      return;
    }
    super._setFastBatch(cold, names, values, mask, tpl);
  }
}

/**
 * Create a new BunContext
 *
 * @param request - Web API Request object
 * @param clientIp - The client address, or a resolver called on the first `ctx.ip` read
 * @param proxy - Proxy-trust policy for client-address resolution
 * @param server - Platform server reference; when supplied (and `clientIp` is not),
 *   `ctx.ip` resolves from `server.requestIP` on the first read with no per-request closure
 * @returns BunContext instance
 */
export function createBunContext(
  request: Request,
  clientIp?: string | (() => string),
  proxy: ProxyTrust = false,
  server?: ReturnType<typeof Bun.serve>,
  ipState?: BunIpState
): BunContext {
  return new BunContext(request, clientIp, proxy, server, ipState);
}
