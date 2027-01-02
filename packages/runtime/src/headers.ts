import type { IncomingHeaders, ProxyTrust } from '@nextrush/types';
import { createNullProtoBag, NULL_PROTO } from './null-proto';
import {
  isTrustedPeer,
  isValidClientIp,
  resolveByHopCount,
  resolveByPeerList,
} from './proxy-trust';

import { PROXY_HEADERS_SYM, PROXY_MAT_SYM } from './symbols';

type BunHeadersWithJson = Headers & {
  toJSON?: () => Record<string, string | string[]>;
};

interface LazyHeadersTarget {
  [PROXY_HEADERS_SYM]?: Headers & { toJSON: () => Record<string, string | string[]> };
  [PROXY_MAT_SYM]?: Record<string, string | string[]>;
}

function LazyHeadersTargetCtor(
  this: LazyHeadersTarget,
  headers: Headers & { toJSON: () => Record<string, string | string[]> }
): void {
  this[PROXY_HEADERS_SYM] = headers;
  this[PROXY_MAT_SYM] = undefined;
}
LazyHeadersTargetCtor.prototype = NULL_PROTO;

const createLazyHeadersTarget = LazyHeadersTargetCtor as unknown as new (
  headers: Headers & { toJSON: () => Record<string, string | string[]> }
) => LazyHeadersTarget;

function ensureMaterialized(target: LazyHeadersTarget): Record<string, string | string[]> {
  const materialized = target[PROXY_MAT_SYM];
  if (materialized !== undefined) return materialized;
  const h = target[PROXY_HEADERS_SYM];
  if (h === undefined) return target as unknown as Record<string, string | string[]>;
  const record: Record<string, string | string[]> = h.toJSON();
  const setCookie = record['set-cookie'];
  if (Array.isArray(setCookie) && setCookie.length === 1) {
    const firstCookie = setCookie[0];
    if (firstCookie !== undefined) record['set-cookie'] = firstCookie;
  }
  for (const key of Object.keys(record)) {
    (target as unknown as Record<string, string | string[]>)[key] = record[key]!;
  }
  target[PROXY_MAT_SYM] = target as unknown as Record<string, string | string[]>;
  return target as unknown as Record<string, string | string[]>;
}

const isInternalProxySym = (prop: PropertyKey): boolean =>
  prop === PROXY_HEADERS_SYM || prop === PROXY_MAT_SYM;

const HEADERS_PROXY_HANDLER: ProxyHandler<LazyHeadersTarget> = {
  get(target, prop, receiver) {
    const materialized = target[PROXY_MAT_SYM];
    if (typeof prop === 'string') {
      if (materialized !== undefined) return Reflect.get(materialized, prop, receiver) as unknown;
      const h = target[PROXY_HEADERS_SYM];
      if (h === undefined) return Reflect.get(target, prop, receiver) as unknown;
      if (prop.toLowerCase() !== prop) return undefined;
      if (prop === 'set-cookie') {
        const cookies = h.getSetCookie();
        return cookies.length === 0 ? undefined : cookies.length === 1 ? cookies[0] : cookies;
      }
      try {
        return h.get(prop) ?? undefined;
      } catch {
        return undefined;
      }
    }
    if (isInternalProxySym(prop)) return undefined;
    return Reflect.get(materialized ?? target, prop, receiver) as unknown;
  },
  has(target, prop) {
    if (isInternalProxySym(prop)) return false;
    const materialized = target[PROXY_MAT_SYM];
    if (materialized !== undefined) return prop in materialized;
    if (typeof prop !== 'string') return prop in target;
    const h = target[PROXY_HEADERS_SYM];
    if (h === undefined) return prop in target;
    if (prop !== prop.toLowerCase()) return false;
    try {
      return h.has(prop);
    } catch {
      return false;
    }
  },
  set(target, prop, value, receiver) {
    if (isInternalProxySym(prop)) return false;
    return Reflect.set(ensureMaterialized(target), prop, value, receiver);
  },
  deleteProperty(target, prop) {
    if (isInternalProxySym(prop)) return false;
    return Reflect.deleteProperty(ensureMaterialized(target), prop);
  },
  ownKeys(target) {
    return Reflect.ownKeys(ensureMaterialized(target)).filter((k) => !isInternalProxySym(k));
  },
  getOwnPropertyDescriptor(target, prop) {
    if (isInternalProxySym(prop)) return undefined;
    return Reflect.getOwnPropertyDescriptor(ensureMaterialized(target), prop);
  },
  preventExtensions(target) {
    ensureMaterialized(target);
    Reflect.deleteProperty(target, PROXY_HEADERS_SYM);
    Reflect.deleteProperty(target, PROXY_MAT_SYM);
    return Reflect.preventExtensions(target);
  },
  defineProperty(target, prop, descriptor) {
    if (isInternalProxySym(prop)) return false;
    return Reflect.defineProperty(ensureMaterialized(target), prop, descriptor);
  },
};

export function headersToRecord(headers: Headers): IncomingHeaders {
  const getJson = (headers as BunHeadersWithJson).toJSON;
  if (typeof getJson === 'function') {
    return new Proxy(
      new createLazyHeadersTarget(
        headers as Headers & { toJSON: () => Record<string, string | string[]> }
      ),
      HEADERS_PROXY_HANDLER
    ) as unknown as IncomingHeaders;
  }

  const record = createNullProtoBag();

  const getSetCookie = (headers as { getSetCookie?: () => string[] }).getSetCookie;
  const hasSetCookieApi = typeof getSetCookie === 'function';
  let sawSetCookie = 0;

  headers.forEach((value, key) => {
    if (hasSetCookieApi && key === 'set-cookie') {
      sawSetCookie = 1;
      return;
    }
    const existing = record[key];
    record[key] =
      existing === undefined
        ? value
        : Array.isArray(existing)
          ? (existing.push(value), existing)
          : [existing, value];
  });

  if (sawSetCookie !== 0 && hasSetCookieApi) {
    const cookies = getSetCookie.call(headers);
    if (cookies.length > 0) {
      const firstCookie = cookies[0];
      record['set-cookie'] =
        cookies.length === 1 && firstCookie !== undefined ? firstCookie : cookies;
    }
  }

  return record;
}

export { isValidClientIp };

/**
 * A minimal case-insensitive header lookup, abstracting over Web `Headers`
 * and a Node `IncomingHeaders` record so one IP policy serves all adapters.
 */
export type HeaderLookup = (name: string) => string | undefined;

/**
 * Options for {@link resolveClientIp}.
 */
export interface ClientIpOptions {
  /**
   * Proxy trust specification (RFC-030): `false` trusts nothing (the socket
   * peer is always `ctx.ip`); a `number` trusts exactly that many proxy
   * hops, selecting the corresponding `X-Forwarded-For` entry from the
   * right; a `string[]` of CIDR ranges/IPs trusts only requests whose
   * immediate peer (and every hop it names) falls inside the set.
   */
  trust: ProxyTrust;
  /** The direct socket/connection IP (runtime-specific; the fallback for every trust form). */
  directIp: string;
  /**
   * The immediate connecting peer's address, used to validate a `string[]`
   * trust list. Defaults to `directIp` when omitted — the two are the same
   * value on every adapter that doesn't sit behind its own internal proxy.
   */
  peerIp?: string;
  /**
   * When true, consult Cloudflare's `cf-connecting-ip` before the standard
   * proxy headers. Set by the edge adapter.
   *
   * @security Only safe when traffic arrives exclusively through Cloudflare
   * (which overwrites `cf-connecting-ip`) or when `trust` is an explicit
   * Cloudflare IP/CIDR allowlist. With numeric `trust` behind non-Cloudflare
   * proxies, clients can spoof `cf-connecting-ip`.
   */
  cloudflare?: boolean;
}

/**
 * The single, shared client-IP resolution policy for every adapter (audit F-11, RFC-030).
 *
 * @remarks
 * `trust: false` (default) always returns `directIp` — no header lookup, no
 * allocation, byte-identical to today. Otherwise the chain is walked from
 * the right under the configured trust (hop count or CIDR peer list), never
 * trusting the leftmost (client-authored) entry outright — the vulnerability
 * this policy exists to close (SEC-01). When `cloudflare` is set,
 * `cf-connecting-ip` is consulted first for explicit CIDR allowlists or
 * socketless runtimes (`directIp === ''`); with numeric `trust`, a non-empty
 * `directIp`, and a non-empty `x-forwarded-for`, hop-count walking runs first
 * so callers cannot spoof `cf-connecting-ip` ahead of hop validation.
 *
 * Centralizing this here means Node, Bun, Deno, and Edge resolve `ctx.ip`
 * identically for a given header set and trust configuration.
 *
 * @param get - Case-insensitive header lookup.
 * @param options - Trust + direct-IP + platform options.
 * @returns The resolved client IP (may be empty if unavailable).
 */
export function resolveClientIp(get: HeaderLookup, options: ClientIpOptions): string {
  const { trust, directIp, cloudflare = false, peerIp = directIp } = options;

  if (trust === false) return directIp;

  const peerTrusted = typeof trust === 'number' || isTrustedPeer(peerIp, trust);
  if (!peerTrusted) return directIp;

  const forwarded = get('x-forwarded-for');

  if (typeof trust === 'number') {
    if (forwarded && directIp !== '') {
      return resolveByHopCount(forwarded, trust) ?? directIp;
    }
    if (cloudflare) {
      const cf = isValidClientIp(get('cf-connecting-ip'));
      if (cf) return cf;
    }
    return (forwarded ? resolveByHopCount(forwarded, trust) : undefined) ?? directIp;
  }

  if (cloudflare) {
    const cf = isValidClientIp(get('cf-connecting-ip'));
    if (cf) return cf;
  }

  if (forwarded) {
    const resolved = resolveByPeerList(forwarded, trust, peerIp);
    if (resolved) return resolved;
    return directIp;
  }

  const realIp = isValidClientIp(get('x-real-ip'));
  if (realIp) return realIp;

  return directIp;
}

/** Build a {@link HeaderLookup} over a Web `Headers` instance. */
function webHeaderLookup(request: Request): HeaderLookup {
  return (name) => request.headers.get(name) ?? undefined;
}

/**
 * Extract the client IP from a Web API Request under the given proxy trust.
 *
 * @remarks
 * Delegates to the shared {@link resolveClientIp} policy so Bun/Deno behave
 * identically to Node and Edge (precedence + format validation).
 *
 * @param request - Web API Request
 * @param directIp - The direct socket/connection IP (runtime-specific)
 * @param trust - Proxy trust specification (RFC-030); `directIp` also serves as the peer address
 * @returns Client IP string (may be empty if unavailable)
 */
export function getClientIp(request: Request, directIp: string, trust: ProxyTrust): string {
  return resolveClientIp(webHeaderLookup(request), { trust, directIp });
}

/**
 * Extract the client IP for Cloudflare-style edge runtimes under the given proxy trust.
 *
 * @remarks
 * Adds Cloudflare's `cf-connecting-ip` to the front of the shared
 * {@link resolveClientIp} precedence. Edge has no socket peer address, so a
 * `string[]` (CIDR peer list) trust cannot be validated here — callers reject
 * that combination at boot (RFC-030 §8.6).
 *
 * @param request - Web API Request
 * @param trust - Proxy trust specification (RFC-030)
 * @returns Client IP string (may be empty if unavailable)
 */
export function getEdgeClientIp(
  request: Request,
  trust: ProxyTrust,
  cloudflare = true
): string {
  return resolveClientIp(webHeaderLookup(request), {
    trust,
    directIp: '',
    cloudflare,
  });
}
