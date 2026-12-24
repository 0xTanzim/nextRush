import { parseIpv4Int, parseIpv6Groups } from '@nextrush/shared/net';

export { parseIpv4Int, parseIpv6Groups };

export function isValidClientIp(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.includes('%')) return undefined;
  return parseIpv4Int(trimmed) !== undefined || parseIpv6Groups(trimmed) !== undefined
    ? trimmed
    : undefined;
}

const MAX_XFF_HOPS = 128;

interface CompiledPeer {
  readonly k: number;
  readonly n: number;
  readonly m: number;
  readonly v: readonly number[] | null;
  readonly x: string | null;
}

interface CachedPeerList {
  readonly snapshot: readonly string[];
  readonly rules: readonly CompiledPeer[];
  readonly frozen: boolean;
}

const makePeer = (
  k: number,
  n: number,
  m: number,
  v: readonly number[] | null,
  x: string | null
): CompiledPeer => ({ k, n, m, v, x });

const UNMATCHABLE_PEER = makePeer(0, 0, 0, null, null);
const COMPILED_PEER_CACHE = new WeakMap<readonly string[], CachedPeerList>();

function matchesSnapshot(snapshot: readonly string[], list: readonly string[]): boolean {
  const len = snapshot.length;
  if (len !== list.length) return false;
  for (let i = 0; i < len; i++) {
    if (snapshot[i] !== list[i]) return false;
  }
  return true;
}

function getCompiledPeers(list: readonly string[]): readonly CompiledPeer[] {
  const cached = COMPILED_PEER_CACHE.get(list);
  if (cached !== undefined && (cached.frozen || matchesSnapshot(cached.snapshot, list))) {
    return cached.rules;
  }
  const snapshot = list.slice();
  const rules = snapshot.map(compilePeerEntry);
  COMPILED_PEER_CACHE.set(list, { snapshot, rules, frozen: Object.isFrozen(list) });
  return rules;
}

function compilePeerEntry(entry: string): CompiledPeer {
  const slash = entry.indexOf('/');
  const rawIp = slash >= 0 ? entry.slice(0, slash) : entry;
  if (rawIp.includes('%')) return UNMATCHABLE_PEER;
  const v4 = parseIpv4Int(rawIp);
  if (slash >= 0) {
    const pStr = entry.slice(slash + 1);
    const validPrefix =
      /^\d{1,3}$/.test(pStr) && !(pStr.length > 1 && pStr.charCodeAt(0) === 48);
    const p = validPrefix ? Number(pStr) : -1;
    if (v4 !== undefined && p >= 0 && p <= 32) {
      const mask = p === 0 ? 0 : (~0 << (32 - p)) >>> 0;
      return makePeer(4, (v4 & mask) >>> 0, mask, null, null);
    }
    if (p >= 0 && p <= 128) {
      const groups = parseIpv6Groups(rawIp);
      if (groups) return makePeer(6, 0, p, groups, null);
    }
    return UNMATCHABLE_PEER;
  }
  if (v4 !== undefined) return makePeer(4, v4, 0xffffffff, null, null);
  const groups = parseIpv6Groups(rawIp);
  return groups !== undefined
    ? makePeer(6, 0, 128, groups, null)
    : makePeer(0, 0, 0, null, rawIp);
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

function mappedIpv4(groups: readonly number[] | undefined): number | undefined {
  if (
    groups !== undefined &&
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return ((groups[6]! << 16) | groups[7]!) >>> 0;
  }
  return undefined;
}

/** Whether `ip` falls within any entry of `list` (bare IP or CIDR, snapshot-validated cache). */
export function isTrustedPeer(ip: string, list: readonly string[]): boolean {
  if (ip.includes('%')) return false;
  const norm = ip;
  const rules = getCompiledPeers(list);
  let v4 = parseIpv4Int(norm);
  let v6: number[] | undefined;
  if (v4 === undefined) {
    v6 = parseIpv6Groups(norm);
    v4 = mappedIpv4(v6);
  }
  for (const r of rules) {
    if (r.k === 4) {
      if (v4 !== undefined && ((v4 & r.m) >>> 0) === r.n) return true;
    } else if (r.k === 6) {
      if (v6 !== undefined && matchIpv6Prefix(v6, r.v!, r.m)) {
        return true;
      }
    } else if (r.x !== null && r.x === norm) {
      return true;
    }
  }
  return false;
}

function walkXffRightToLeft(
  forwarded: string,
  onEntry: (entry: string, hop: number) => string | null | undefined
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
    if (hit !== undefined) return hit ?? undefined;
    if (comma === -1) break;
    end = comma;
    hop++;
  }
  return undefined;
}

/** Resolve client IP from an XFF chain by hop count via zero-alloc right-to-left scan. */
export function resolveByHopCount(forwarded: string, hopCount: number): string | undefined {
  if (!Number.isInteger(hopCount) || hopCount < 1) return undefined;
  return walkXffRightToLeft(forwarded, (raw, hop) => {
    const c = isValidClientIp(raw);
    if (c === undefined) return null;
    return hop === hopCount ? c : undefined;
  });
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
    if (c === undefined) return null;
    return !isTrustedPeer(c, trustedPeers) ? c : undefined;
  });
}
