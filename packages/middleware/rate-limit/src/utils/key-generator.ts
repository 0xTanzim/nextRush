import type { Context } from '@nextrush/types';
import {
  isIpInCidr,
  isValidIpv4,
  isValidIpv6,
  normalizeCanonicalIp,
  parseIpv4Int,
  parseIpv6Groups,
} from '@nextrush/http-codec/net';
import {
  CIDR_MAX_IPV4,
  CIDR_MAX_IPV6,
  CIDR_PATTERN,
  DEFAULT_KEY_PREFIX,
  INVALID_IP_BUCKET,
} from '../constants';

export { isValidIpv4, isValidIpv6 };

function isCleanLowerNoPortOrZone(ip: string): boolean {
  const len = ip.length;
  if (len === 0 || ip.charCodeAt(0) <= 0x20 || ip.charCodeAt(len - 1) <= 0x20) return false;
  for (let i = 0; i < len; i++) {
    const c = ip.charCodeAt(i);
    if (c === 0x5b || c === 0x5d || c === 0x25 || c === 0x3a || (c >= 0x41 && c <= 0x5a)) {
      return false;
    }
  }
  return true;
}

export function normalizeIp(ip: string): string {
  if (isCleanLowerNoPortOrZone(ip) && isValidIpv4(ip)) return ip;

  const len = ip.length;
  if (len >= 2 && ip.charCodeAt(0) > 0x20 && ip.charCodeAt(len - 1) > 0x20) {
    if (len >= 8 && len <= 22 && (ip.startsWith('::ffff:') || ip.startsWith('::FFFF:'))) {
      const tail = ip.slice(7);
      if (isCleanLowerNoPortOrZone(tail) && isValidIpv4(tail)) {
        return tail;
      }
    }
    // Fast-path only clean IPv6 that is already compressed/non-expanded or handle via parseIpv6Groups
    if (ip === '::1' || ip === '::') return ip;
  }

  return normalizeCanonicalIp(ip);
}

/**
 * Default key generator using IP address
 *
 * @remarks
 * Reads `ctx.ip` only — the app-level `proxy` option (RFC-030) already
 * resolves the client IP behind any configured proxy trust before the
 * request reaches middleware, so rate-limiting no longer scans its own
 * copy of proxy headers (the SEC-01 bypass: an unauthenticated header
 * scan independent of `ctx.ip`'s own trust decision).
 */
export function defaultKeyGenerator(ctx: Context): string {
  return `${DEFAULT_KEY_PREFIX}${normalizeIp(ctx.ip || '') || INVALID_IP_BUCKET}`;
}

export function ipv4ToInt(ip: string): number {
  return parseIpv4Int(ip) ?? 0;
}

export function isIpv4IntInCidr(ipInt: number, networkInt: number, mask: number): boolean {
  return ((ipInt & mask) >>> 0) === networkInt;
}

export function expandIpv6(ip: string): number[] {
  return parseIpv6Groups(ip) ?? [];
}

export function isIpv6InCompiledCidr(ip: string, cidrGroups: readonly number[], prefix: number): boolean {
  const ipGroups = parseIpv6Groups(ip);
  if (ipGroups === undefined || cidrGroups.length !== 8) return false;

  let bitsRemaining = prefix;
  for (let i = 0; i < 8 && bitsRemaining > 0; i++) {
    const bits = bitsRemaining < 16 ? bitsRemaining : 16;
    const mask = bits === 16 ? 0xffff : (0xffff << (16 - bits)) & 0xffff;
    if ((ipGroups[i]! & mask) !== (cidrGroups[i]! & mask)) return false;
    bitsRemaining -= bits;
  }
  return true;
}

export function parseCidr(entry: string): { ip: string; prefix: number } | null {
  const match = entry.match(CIDR_PATTERN);
  if (!match?.[1] || !match[2]) return null;

  const ip = match[1];
  if (ip.includes('%')) return null;
  const prefix = parseInt(match[2], 10);

  if (isValidIpv4(ip)) {
    if (prefix < 0 || prefix > CIDR_MAX_IPV4) return null;
    return { ip, prefix };
  }

  if (isValidIpv6(ip)) {
    if (prefix < 0 || prefix > CIDR_MAX_IPV6) return null;
    return { ip, prefix };
  }

  return null;
}

/**
 * Check if IP is in a list (supports CIDR notation)
 *
 * @example
 * ```typescript
 * isIpInList('192.168.1.50', ['192.168.1.0/24']); // true
 * isIpInList('192.168.2.1', ['192.168.1.0/24']);  // false
 * isIpInList('10.0.0.1', ['10.0.0.1']);           // true (exact match)
 * ```
 */
export function isIpInList(ip: string, list: string[]): boolean {
  const normalizedIp = normalizeIp(ip);
  if (normalizedIp === '') return false;

  return list.some((entry) => {
    const cidr = parseCidr(entry);
    if (cidr) {
      return isIpInCidr(normalizedIp, `${cidr.ip}/${String(cidr.prefix)}`);
    }

    const normalizedEntry = normalizeIp(entry);
    return normalizedEntry !== '' && normalizedEntry === normalizedIp;
  });
}
