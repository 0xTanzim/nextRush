import { getClientIp, getRuntime, OutgoingResponse, sameHeaderName, serializeJson, WebContextBase, type WebStreamRunners } from '@nextrush/runtime';
import type { ProxyTrust, ResponseOptions } from '@nextrush/types';
import { GET_RESPONSE_HEADER_KEY, REMOVE_RESPONSE_HEADER_KEY } from '@nextrush/http-codec/symbols';
import { hdrBit } from '@nextrush/http-codec/http';

interface DenoConnInfo {
  remoteAddr?: { hostname: string };
}
type DenoIpState = [proxy: ProxyTrust, connInfo: DenoConnInfo];

const IS_DENO = typeof (globalThis as { Deno?: unknown }).Deno !== 'undefined';

let lastEagerJsonBody: string | null = null;

function denoResponseJson(payload: unknown, init: ResponseInit): Response {
  lastEagerJsonBody = null;
  const body = serializeJson(payload);
  const res = new Response(body, init);
  lastEagerJsonBody = body;
  return res;
}

let cachedDenoStreams: WebStreamRunners | Promise<WebStreamRunners> | undefined;
const DENO_STREAMS = (): WebStreamRunners | Promise<WebStreamRunners> => {
  if (cachedDenoStreams !== undefined) return cachedDenoStreams;
  const current = import('@nextrush/stream').then(
    (m) => {
      const runners = m as unknown as WebStreamRunners;
      if (cachedDenoStreams === current) cachedDenoStreams = runners;
      return runners;
    },
    (err: unknown) => {
      if (cachedDenoStreams === current) cachedDenoStreams = undefined;
      throw err;
    }
  );
  cachedDenoStreams = current;
  return current;
};

export class DenoContext extends WebContextBase {
  declare private _denoJsonBody: string | null;
  private _fastHdrMask = 0;
  private _fastHdrIdx: Map<string, number> | undefined = undefined;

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
      DENO_STREAMS,
      undefined,
      maxBodySize,
      undefined,
      undefined,
      trustedContentLength
    );
    this._denoJsonBody = null;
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
    return this._denoJsonBody;
  }

  override json(data: unknown, statusOrOptions?: number | ResponseOptions): void {
    if (this.responded) return;
    this._applyStatusOrOptions(statusOrOptions, 'json');
    if (IS_DENO && this._tryCommitEagerJson(data, denoResponseJson)) {
      this._denoJsonBody = lastEagerJsonBody;
      lastEagerJsonBody = null;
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
      const idxMap = this._fastHdrIdx;
      this._fastHdrMask |= mask;
      for (let i = 0; i < names.length; i++) {
        const name = names[i]!;
        if (idxMap !== undefined) idxMap.set(name.toLowerCase(), pairs.length);
        pairs.push([name, values[i]!]);
      }
      if (idxMap === undefined && pairs.length > 8) {
        const map = new Map<string, number>();
        for (let i = 0; i < pairs.length; i++) {
          map.set(pairs[i]![0].toLowerCase(), i);
        }
        this._fastHdrIdx = map;
      }
      return;
    }
    for (let i = 0; i < names.length; i++) this._setFastHeader(cold, names[i]!, values[i]!);
  }

  protected override _setFastHeader(cold: unknown[], field: string, str: string): void {
    const pairs = (cold[13] ??= []) as [string, string][];
    const idxMap = this._fastHdrIdx;
    if (idxMap !== undefined) {
      const lower = field.toLowerCase();
      const existingIdx = idxMap.get(lower);
      if (existingIdx !== undefined) {
        const pair = pairs[existingIdx]!;
        pair[0] = field;
        pair[1] = str;
        return;
      }
      idxMap.set(lower, pairs.length);
      this._fastHdrMask |= hdrBit(field);
      pairs.push([field, str]);
      return;
    }
    const bit = hdrBit(field);
    if ((this._fastHdrMask & bit) !== 0) {
      for (const pair of pairs) {
        if (sameHeaderName(pair[0], field)) {
          pair[0] = field;
          pair[1] = str;
          return;
        }
      }
    }
    this._fastHdrMask |= bit;
    pairs.push([field, str]);
    if (pairs.length > 8) {
      const map = new Map<string, number>();
      for (let i = 0; i < pairs.length; i++) {
        map.set(pairs[i]![0].toLowerCase(), i);
      }
      this._fastHdrIdx = map;
    }
  }

  protected override _mergeFastHeaders(merged: Headers, fastHeaders: unknown): void {
    const pairs = fastHeaders as [string, string][];
    for (const pair of pairs) {
      if (sameHeaderName(pair[0], 'set-cookie')) {
        merged.append(pair[0], pair[1]);
      } else {
        merged.set(pair[0], pair[1]);
      }
    }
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

  [GET_RESPONSE_HEADER_KEY](field: string): string | undefined {
    const cold = this._cold;
    if (cold?.[5] !== undefined) {
      return cold[5].getHeader(field);
    }
    const pairs = cold?.[13] as [string, string][] | undefined;
    if (pairs === undefined) return undefined;
    if (this._fastHdrIdx !== undefined) {
      const idx = this._fastHdrIdx.get(field.toLowerCase());
      return idx !== undefined ? pairs[idx]![1] : undefined;
    }
    for (let i = pairs.length - 1; i >= 0; i--) {
      if (sameHeaderName(pairs[i]![0], field)) return pairs[i]![1];
    }
    return undefined;
  }

  [REMOVE_RESPONSE_HEADER_KEY](field: string): void {
    const cold = this._cold;
    if (cold?.[5] !== undefined) {
      cold[5].removeHeader(field);
    }
    const pairs = cold?.[13] as [string, string][] | undefined;
    if (pairs === undefined) return;
    let removed = false;
    for (let i = pairs.length - 1; i >= 0; i--) {
      if (sameHeaderName(pairs[i]![0], field)) {
        pairs.splice(i, 1);
        removed = true;
      }
    }
    if (removed) {
      let mask = 0;
      const idxMap = this._fastHdrIdx;
      if (idxMap !== undefined) idxMap.clear();
      for (let i = 0; i < pairs.length; i++) {
        const name = pairs[i]![0];
        mask |= hdrBit(name);
        if (idxMap !== undefined) idxMap.set(name.toLowerCase(), i);
      }
      this._fastHdrMask = mask;
    }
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
