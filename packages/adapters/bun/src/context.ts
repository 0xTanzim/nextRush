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
import { runNDJSONStream, runSSEStream, runTextStream } from '@nextrush/stream';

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
const BUN_STREAMS = Object.freeze({ runTextStream, runSSEStream, runNDJSONStream });

type BunIpState = [
  proxy: ProxyTrust,
  server: ReturnType<typeof Bun.serve>,
  resolvedIp: string | undefined,
];

export class BunContext extends WebContextBase {
  // WHY: Pack optional server IP lookup state into 1 nullable tuple slot so
  // contexts without a server add only 1 slot instead of 3 over WebContextBase.
  declare private _bunIp: BunIpState | undefined;

  constructor(
    request: Request,
    clientIp?: string | (() => string),
    proxy: ProxyTrust = false,
    server?: ReturnType<typeof Bun.serve>
  ) {
    const direct = clientIp ?? '';
    const useServerIp = clientIp === undefined && server !== undefined;
    const ip: string | (() => string) = useServerIp
      ? ''
      : proxy === false
        ? direct
        : () => getClientIp(request, typeof direct === 'string' ? direct : direct(), proxy);

    // WHY: Inline runtime literal when executing under native Bun avoids a cross-package call per request.
    super(request, ip, typeof Bun !== 'undefined' ? 'bun' : getRuntime(), BUN_STREAMS);

    this._bunIp = useServerIp ? [proxy, server, undefined] : undefined;
  }

  override get ip(): string {
    const state = this._bunIp;
    if (state === undefined) {
      return super.ip;
    }
    let resolved = state[2];
    if (resolved === undefined) {
      const direct = state[1].requestIP(this._req)?.address ?? '';
      resolved = state[0] === false ? direct : getClientIp(this._req, direct, state[0]);
      state[2] = resolved;
    }
    return resolved;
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
  server?: ReturnType<typeof Bun.serve>
): BunContext {
  return new BunContext(request, clientIp, proxy, server);
}
