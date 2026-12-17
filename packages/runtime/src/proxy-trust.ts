import { parseIpv4Int, parseIpv6Groups } from '@nextrush/types/utils';
import { isValidClientIp } from './headers';

const IPV4_MAPPED_PREFIX = /^::ffff:/i;

function normalizeForCidr(ip: string): string {
  return ip.replace(IPV4_MAPPED_PREFIX, '');
}

export { parseIpv4Int, parseIpv6Groups };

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
