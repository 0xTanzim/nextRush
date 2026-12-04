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

import { getClientIp, getRuntime, serializeJson, WebContextBase } from '@nextrush/runtime';
import type { ProxyTrust, ResponseOptions } from '@nextrush/types';

interface DenoConnInfo {
  remoteAddr?: { hostname: string };
}
type DenoIpState = [proxy: ProxyTrust, connInfo: DenoConnInfo];

const IS_DENO = typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined';

function denoResponseJson(payload: unknown, init: ResponseInit): Response {
  return Response.json(payload, init);
}

const DENO_STREAMS = () => import('@nextrush/stream');

export class DenoContext extends WebContextBase {
  declare private _denoRawJson: unknown;

  constructor(
    request: Request,
    connInfo?: DenoConnInfo,
    proxy: ProxyTrust = false
  ) {
    const ip: unknown =
      connInfo !== undefined
        ? proxy === false
          ? connInfo
          : [proxy, connInfo]
        : proxy === false
          ? ''
          : () => getClientIp(request, '', proxy);

    super(request, ip, IS_DENO ? 'deno' : getRuntime(), DENO_STREAMS);
    this._denoRawJson = undefined;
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

  /** @internal */
  protected override _getEagerJsonBody(): string | null {
    return serializeJson(this._denoRawJson);
  }

  override json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'json');
    if (IS_DENO && this._tryCommitEagerJson(data, denoResponseJson)) {
      this._denoRawJson = data;
      return;
    }
    this._commitJsonFast(data);
  }
}

export function createDenoContext(
  request: Request,
  connInfo?: { remoteAddr?: { hostname: string } },
  proxy: ProxyTrust = false
): DenoContext {
  return new DenoContext(request, connInfo, proxy);
}
