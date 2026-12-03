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

// Tuple rules [kind (4|6|0), netOrGroupsOrExact, maskOrPrefix] keep zero property-name bloat.
type CompiledPeerRule =
  | readonly [4, number, number]
  | readonly [6, readonly number[], number]
  | readonly [0, string, 0];

const COMPILED_PEER_CACHE = new WeakMap<readonly string[], readonly CompiledPeerRule[]>();

function compilePeerEntry(entry: string): CompiledPeerRule {
  const slash = entry.indexOf('/');
  if (slash > 0) {
    const rawIp = normalizeForCidr(entry.slice(0, slash));
    const pStr = entry.slice(slash + 1);
    const p = /^\d{1,3}$/.test(pStr) ? Number(pStr) : -1;
    const v4 = parseIpv4Int(rawIp);
    if (v4 !== undefined && p >= 0 && p <= 32) {
      const mask = p === 0 ? 0 : (~0 << (32 - p)) >>> 0;
      return [4, (v4 & mask) >>> 0, mask];
    }
    if (p >= 0 && p <= 128) {
      const groups = parseIpv6Groups(rawIp);
      if (groups) return [6, groups, p];
    }
  } else {
    const rawIp = normalizeForCidr(entry);
    const v4 = parseIpv4Int(rawIp);
    if (v4 !== undefined) return [4, v4, 0xffffffff];
    return [0, rawIp, 0];
  }
  return [0, normalizeForCidr(entry), 0];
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
    if (r[0] === 4) {
      if (v4 !== undefined && ((v4 & r[2]) >>> 0) === r[1]) return true;
    } else if (r[0] === 6) {
      if (v4 === undefined && (v6 ??= parseIpv6Groups(norm)) && matchIpv6Prefix(v6, r[1], r[2])) return true;
    } else if (r[1] === norm) {
      return true;
    }
  }
  return false;
}

/** Split a raw `X-Forwarded-For` value into its comma-separated entries, trimmed. */
function splitChain(forwarded: string): string[] {
  return forwarded.split(',').map((entry) => entry.trim());
}

/**
 * Resolve the trusted client IP from an `X-Forwarded-For` chain under a hop-count trust.
 *
 * @remarks
/**
 * Resolve the trusted client IP from an `X-Forwarded-For` chain under a hop-count trust.
 *
 * @remarks
 * The resolved entry is `chain.length - hopCount` positions from the left
 * (equivalently, the `hopCount`-th entry counting from the right): hop
 * count 1 means the direct peer is the one trusted proxy, and the
 * *rightmost* chain entry is what that proxy itself observed as its own
 * peer (tasks.md 4.2: `proxy: 1` with `'203.0.113.9, 10.0.0.5'` resolves
 * `10.0.0.5`). The chain is walked further left past a malformed entry
 * rather than trusting it. Returns `undefined` (never a fallback value)
 * when no valid entry remains, so the caller can still try `x-real-ip`
 * before giving up.
 */
export function resolveByHopCount(forwarded: string, hopCount: number): string | undefined {
  const chain = splitChain(forwarded);
  for (let index = chain.length - hopCount; index >= 0; index -= 1) {
    const candidate = isValidClientIp(chain[index]);
    if (candidate) return candidate;
  }
  return undefined;
}

/**
 * Resolve the trusted client IP from an `X-Forwarded-For` chain under a
 * trusted-peer CIDR list.
 *
 * @remarks
 * The immediate connecting peer must itself be in `trustedPeers` or
 * resolution is refused outright — a forged header from an untrusted peer
 * is never consulted, including its `x-real-ip`. Once the peer is trusted,
 * the chain is walked right to left while each successive entry is also in
 * `trustedPeers`; the first entry outside the set is the resolved client
 * IP. Returns `undefined` when the peer is untrusted or the chain is
 * trusted end to end with no client-claim entry found.
 */
export function resolveByPeerList(
  forwarded: string,
  trustedPeers: readonly string[],
  peerIp: string
): string | undefined {
  if (!isTrustedPeer(peerIp, trustedPeers)) return undefined;

  const chain = splitChain(forwarded);
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const candidate = isValidClientIp(chain[index]);
    if (!candidate) continue;
    if (!isTrustedPeer(candidate, trustedPeers)) return candidate;
  }
  return undefined;
}
