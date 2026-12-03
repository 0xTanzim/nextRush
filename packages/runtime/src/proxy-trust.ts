/**
 * @nextrush/runtime - Typed proxy-trust boundary (RFC-030, SEC-01)
 *
 * CIDR matching and the trust-gated `X-Forwarded-For` chain walk that
 * {@link resolveClientIp} in `./headers.ts` delegates to. Relocated here
 * (rather than duplicated in `@nextrush/rate-limit`) so the trust policy and
 * `ctx.ip` resolution share exactly one implementation.
 *
 * @packageDocumentation
 */

import { isValidClientIp } from './headers';

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEX4_RE = /^[\da-fA-F]{1,4}$/;
const IPV4_MAPPED_PREFIX = /^::ffff:/i;

function normalizeForCidr(ip: string): string {
  return ip.replace(IPV4_MAPPED_PREFIX, '');
}

/** Parse dotted-decimal IPv4 into unsigned 32-bit int, or `undefined` if malformed. */
export function parseIpv4Int(value: string): number | undefined {
  const m = IPV4_RE.exec(value);
  if (!m) return undefined;
  const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]), d = Number(m[4]);
  return (a | b | c | d) > 255 ? undefined : ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

/** Parse IPv6 (including `::` compression and trailing IPv4) into 8 16-bit groups. */
export function parseIpv6Groups(ip: string): number[] | undefined {
  const halves = ip.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : undefined;
  const parts = tail ? head.concat(tail) : ip.split(':');
  const last = parts[parts.length - 1];
  const hasDot = last?.includes('.') ?? false;
  const v4 = hasDot ? parseIpv4Int(last!) : undefined;
  if (hasDot && v4 === undefined) return undefined;
  if (tail && v4 !== undefined && head.length > 0 && tail.length === 0) return undefined;
  const slots = parts.length + (v4 !== undefined ? 1 : 0);
  if (tail ? slots > 7 : slots !== 8) return undefined;
  const out: number[] = [];
  const pushPart = (p: string, isLast: boolean): boolean => {
    if (isLast && v4 !== undefined) {
      out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      return true;
    }
    if (!HEX4_RE.test(p)) return false;
    out.push(Number.parseInt(p, 16));
    return true;
  };
  for (let i = 0; i < head.length; i++) if (!pushPart(head[i]!, !tail && i === head.length - 1)) return undefined;
  if (tail) {
    for (let k = 8 - slots; k > 0; k--) out.push(0);
    for (let i = 0; i < tail.length; i++) if (!pushPart(tail[i]!, i === tail.length - 1)) return undefined;
  }
  return out.length === 8 ? out : undefined;
}

const MAX_XFF_HOPS = 128;

// Monomorphic rule shape (k: 4=IPv4, 6=IPv6, 0=exact) prevents tuple Map/ElementsKind deopts.
interface CompiledPeer {
  readonly k: number;
  readonly n: number;
  readonly m: number;
  readonly v: readonly number[] | null;
  readonly x: string | null;
}

const makePeer = (
  k: number,
  n: number,
  m: number,
  v: readonly number[] | null,
  x: string | null
): CompiledPeer => ({ k, n, m, v, x });

const COMPILED_PEER_CACHE = new WeakMap<readonly string[], readonly CompiledPeer[]>();

function compilePeerEntry(entry: string): CompiledPeer {
  const slash = entry.indexOf('/');
  const rawIp = normalizeForCidr(slash > 0 ? entry.slice(0, slash) : entry);
  const v4 = parseIpv4Int(rawIp);
  if (slash > 0) {
    const pStr = entry.slice(slash + 1);
    const p = /^\d{1,3}$/.test(pStr) ? Number(pStr) : -1;
    if (v4 !== undefined && p >= 0 && p <= 32) {
      const mask = p === 0 ? 0 : (~0 << (32 - p)) >>> 0;
      return makePeer(4, (v4 & mask) >>> 0, mask, null, null);
    }
    if (p >= 0 && p <= 128) {
      const groups = parseIpv6Groups(rawIp);
      if (groups) return makePeer(6, 0, p, groups, null);
    }
  } else if (v4 !== undefined) {
    return makePeer(4, v4, 0xffffffff, null, null);
  }
  return makePeer(0, 0, 0, null, rawIp);
}

function matchIpv6Prefix(ipG: readonly number[], cidrG: readonly number[], p: number): boolean {
  let rem = p;
  for (let i = 0; i < 8 && rem > 0; i++) {
    const bits = rem < 16 ? rem : 16;
    const mask = bits === 16 ? 0xffff : (0xffff << (16 - bits)) & 0xffff;
    if ((ipG[i]! & mask) !== (cidrG[i]! & mask)) return false;
    rem -= bits;
  }
  return true;
}

/** Whether `ip` falls within any entry of `list` (bare IP or CIDR, cached per list reference). */
export function isTrustedPeer(ip: string, list: readonly string[]): boolean {
  let rules = COMPILED_PEER_CACHE.get(list);
  if (!rules) COMPILED_PEER_CACHE.set(list, (rules = list.map(compilePeerEntry)));
  const norm = normalizeForCidr(ip);
  const v4 = parseIpv4Int(norm);
  let v6: number[] | undefined;
  for (const r of rules) {
    if (r.k === 4) {
      if (v4 !== undefined && ((v4 & r.m) >>> 0) === r.n) return true;
    } else if (r.k === 6) {
      if (v4 === undefined && (v6 ??= parseIpv6Groups(norm)) && matchIpv6Prefix(v6, r.v!, r.m)) {
        return true;
      }
    } else if (r.x === norm) {
      return true;
    }
  }
  return false;
}

function walkXffRightToLeft(
  forwarded: string,
  onEntry: (entry: string, hop: number) => string | undefined
): string | undefined {
  let end = forwarded.length;
  let hop = 1;
  while (end >= 0 && hop <= MAX_XFF_HOPS) {
    const comma = end === 0 ? -1 : forwarded.lastIndexOf(',', end - 1);
    let s = comma + 1;
    let e = end;
    while (s < e && forwarded.charCodeAt(s) <= 0x20) s++;
    while (e > s && forwarded.charCodeAt(e - 1) <= 0x20) e--;
    const hit = onEntry(s === e ? '' : forwarded.slice(s, e), hop);
    if (hit !== undefined) return hit;
    if (comma === -1) break;
    end = comma;
    hop++;
  }
  return undefined;
}

/** Resolve client IP from an XFF chain by hop count via zero-alloc right-to-left scan. */
export function resolveByHopCount(forwarded: string, hopCount: number): string | undefined {
  return walkXffRightToLeft(forwarded, (raw, hop) =>
    hop >= hopCount ? isValidClientIp(raw) : undefined
  );
}

/** Resolve client IP from an XFF chain by trusted-peer CIDR list via zero-alloc right-to-left scan. */
export function resolveByPeerList(
  forwarded: string,
  trustedPeers: readonly string[],
  peerIp: string
): string | undefined {
  if (!isTrustedPeer(peerIp, trustedPeers)) return undefined;
  return walkXffRightToLeft(forwarded, (raw) => {
    const c = isValidClientIp(raw);
    return c && !isTrustedPeer(c, trustedPeers) ? c : undefined;
  });
}
