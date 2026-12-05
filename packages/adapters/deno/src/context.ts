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

import { getClientIp, getRuntime, OutgoingResponse, serializeJson, WebContextBase, type WebStreamRunners } from '@nextrush/runtime';
import { hdrBit, type ProxyTrust, type ResponseOptions } from '@nextrush/types';

interface DenoConnInfo {
  remoteAddr?: { hostname: string };
}
type DenoIpState = [proxy: ProxyTrust, connInfo: DenoConnInfo];

const IS_DENO = typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined';

function denoResponseJson(payload: unknown, init: ResponseInit): Response {
  return Response.json(payload, init);
}

let cachedDenoStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const DENO_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> =>
  (cachedDenoStreams ??= import('@nextrush/stream').then(
    (m) => (cachedDenoStreams = m as unknown as WebStreamRunners)
  ));

export class DenoContext extends WebContextBase {
  declare private _denoRawJson: unknown;
  private _fastHdrMask = 0;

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

  protected override _replayFastHeaders(record: OutgoingResponse, bag: unknown): void {
    const pairs = bag as [string, string][];
    for (const pair of pairs) record.set(pair[0], pair[1]);
  }

  protected override _setFastBatch(
    cold: unknown[],
    names: readonly string[],
    values: readonly string[],
    mask: number
  ): void {
    if ((this._fastHdrMask & mask) === 0 && mask !== -1) {
      const pairs = (cold[13] ??= []) as [string, string][];
      this._fastHdrMask |= mask;
      for (let i = 0; i < names.length; i++) pairs.push([names[i]!, values[i]!]);
      return;
    }
    for (let i = 0; i < names.length; i++) this._setFastHeader(cold, names[i]!, values[i]!);
  }

  protected override _setFastHeader(cold: unknown[], field: string, str: string): void {
    const pairs = (cold[13] ??= []) as [string, string][];
    const bit = hdrBit(field);
    if ((this._fastHdrMask & bit) !== 0) {
      const fLen = field.length;
      let low: string | undefined;
      for (const pair of pairs) {
        if (pair[0].length === fLen && pair[0].toLowerCase() === (low ??= field.toLowerCase())) {
          pair[0] = field;
          pair[1] = str;
          return;
        }
      }
    }
    this._fastHdrMask |= bit;
    pairs.push([field, str]);
  }

  protected override _mergeFastHeaders(merged: Headers, fastHeaders: unknown): void {
    const pairs = fastHeaders as [string, string][];
    for (const pair of pairs) merged.set(pair[0], pair[1]);
  }

  protected override _buildFastResponse(
    bodyStr: string | null,
    status: number,
    contentType: string,
    fastHeaders: unknown
  ): Response {
    this._setFastHeader(this._cold!, 'content-type', contentType);
    return new Response(bodyStr, { status, headers: fastHeaders as [string, string][] });
  }
}

export function createDenoContext(
  request: Request,
  connInfo?: { remoteAddr?: { hostname: string } },
  proxy: ProxyTrust = false
): DenoContext {
  return new DenoContext(request, connInfo, proxy);
}
