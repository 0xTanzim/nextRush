/**
 * @nextrush/adapter-deno - Context Implementation
 *
 * Deno-specific Context implementation using Web Request/Response APIs.
 *
 * @remarks
 * Extends the shared {@link WebContextBase} (F-08, ADR-0010), which owns the
 * response-building logic (json/send/html/redirect/set/getResponse and body
 * suppression, composed from {@link WebResponseBuilder}), the lazy `raw`/
 * `signal`/`triggerTimeout`, the streaming methods, and
 * `get`/`next`/`throw`/`assert` — defined once across the Web adapters rather
 * than copy-pasted per runtime. This file supplies only what is genuinely
 * Deno-specific: resolving `ip` from the connection's `remoteAddr`.
 *
 * @packageDocumentation
 */

import { getClientIp, getRuntime, WebContextBase } from '@nextrush/runtime';
import type { ProxyTrust } from '@nextrush/types';
import { runNDJSONStream, runSSEStream, runTextStream } from '@nextrush/stream';

/**
 * Deno Context implementation
 *
 * @remarks
 * Uses Deno's native Web Request/Response APIs following web standards.
 * The response is built internally (via the inherited {@link WebResponseBuilder}
 * composition) and returned via `getResponse()`.
 *
 * @example
 * ```typescript
 * const ctx = new DenoContext(request);
 * ctx.json({ message: 'Hello from Deno!' });
 * const response = ctx.getResponse();
 * ```
 */
const DENO_STREAMS = Object.freeze({ runTextStream, runSSEStream, runNDJSONStream });

export class DenoContext extends WebContextBase {
  constructor(
    request: Request,
    connInfo?: { remoteAddr?: { hostname: string } },
    proxy: ProxyTrust = false
  ) {
    // Client IP resolution from the connection's remote address.
    //
    // HP-1 trim: when `proxy` is false (default) the connection address IS the
    // client IP, so it is used directly — no header-lookup closure, no
    // `getClientIp` policy call — byte-identical to the policy's own `trust:
    // false` branch. Otherwise resolution goes through the shared policy so
    // precedence/validation match Node/Bun/Edge. The connection address doubles
    // as `directIp` and `peerIp` (Deno's peer IS the direct connection).
    //
    // The connection info is read on the first `ctx.ip` read rather than here: it
    // is a platform property read that most handlers never need.
    const direct = (): string => connInfo?.remoteAddr?.hostname ?? '';
    const ip: string | (() => string) =
      proxy === false ? direct : () => getClientIp(request, direct(), proxy);

    super(request, ip, getRuntime(), DENO_STREAMS);
  }
}

/**
 * Create a new DenoContext
 */
export function createDenoContext(
  request: Request,
  connInfo?: { remoteAddr?: { hostname: string } },
  proxy: ProxyTrust = false
): DenoContext {
  return new DenoContext(request, connInfo, proxy);
}
