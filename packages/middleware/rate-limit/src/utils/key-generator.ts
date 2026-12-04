import type { Context } from '@nextrush/types';
import {
  CIDR_MAX_IPV4,
  CIDR_MAX_IPV6,
  CIDR_PATTERN,
  DEFAULT_KEY_PREFIX,
  IPV4_MAPPED_PREFIX,
  IPV4_MAX_OCTET,
  IPV4_OCTET_COUNT,
} from '../constants';

/**
 * Check if string is valid IPv4
 */
export function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== IPV4_OCTET_COUNT) return false;

  return parts.every((part) => {
    const num = parseInt(part, 10);
    return !isNaN(num) && num >= 0 && num <= IPV4_MAX_OCTET && part === String(num);
  });
}

/**
 * Check if string is valid IPv6
 */
export function isValidIpv6(ip: string): boolean {
  let cleanIp = ip.replace(/^\[|\]$/g, '');

  // Strip zone ID (e.g., %eth0)
  const zoneIdx = cleanIp.indexOf('%');
  if (zoneIdx !== -1) {
    cleanIp = cleanIp.slice(0, zoneIdx);
  }

  // Handle IPv4-mapped IPv6 (e.g., ::ffff:192.168.1.1)
  const ipv4MappedMatch = cleanIp.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (ipv4MappedMatch?.[1] && ipv4MappedMatch[2]) {
    const ipv6Part = ipv4MappedMatch[1].replace(/:$/, '');
    if (!isValidIpv6Segments(ipv6Part)) return false;
    return isValidIpv4(ipv4MappedMatch[2]);
  }

  return isValidIpv6Segments(cleanIp);
}

/**
 * Validate pure IPv6 segment format (no IPv4 suffix)
 */
function isValidIpv6Segments(ip: string): boolean {
  // Handle special cases
  if (ip === '::' || ip === '::1') return true;

  // Check for valid characters
  if (!/^[0-9a-fA-F:]+$/.test(ip)) return false;

  // Only one :: allowed
  const doubleColonCount = (ip.match(/::/g) ?? []).length;
  if (doubleColonCount > 1) return false;

  if (doubleColonCount === 1) {
    const parts = ip.split('::');
    const left = parts[0] ? parts[0].split(':') : [];
    const right = parts[1] ? parts[1].split(':') : [];
    if (left.length + right.length > 7) return false;
    return [...left, ...right].every((seg) => seg.length <= 4);
  }

  // No :: — must have exactly 8 groups
  const groups = ip.split(':');
  if (groups.length !== 8) return false;
  return groups.every((seg) => seg.length >= 1 && seg.length <= 4);
}

/**
 * Normalize IP address for consistent key generation
 * - Removes port numbers
 * - Handles IPv6 brackets
 * - Converts IPv4-mapped IPv6 to IPv4
 */
const IPV4_MAPPED_REGEX = new RegExp(`^${IPV4_MAPPED_PREFIX}(\\d+\\.\\d+\\.\\d+\\.\\d+)$`, 'i');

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
  if (isCleanLowerNoPortOrZone(ip)) return ip;

  const len = ip.length;
  if (len >= 2 && ip.charCodeAt(0) > 0x20 && ip.charCodeAt(len - 1) > 0x20) {
    if (len >= 8 && len <= 22 && (ip.startsWith('::ffff:') || ip.startsWith('::FFFF:'))) {
      const tail = ip.slice(7);
      if (isCleanLowerNoPortOrZone(tail) && isValidIpv4(tail)) {
        return tail;
      }
    }
    let cleanIpv6 = true;
    for (let i = 0; i < len; i++) {
      const c = ip.charCodeAt(i);
      if (c === 0x5b || c === 0x5d || c === 0x25 || c === 0x2e || (c >= 0x41 && c <= 0x5a) || c <= 0x20) {
        cleanIpv6 = false;
        break;
      }
    }
    if (cleanIpv6) return ip;
  }

  let normalized = ip.trim();

  normalized = normalized.replace(/^\[|\]$/g, '');

  // Strip IPv6 zone ID (e.g., %eth0)
  const zoneIdx = normalized.indexOf('%');
  if (zoneIdx !== -1) {
    normalized = normalized.slice(0, zoneIdx);
  }

  const portMatch = normalized.match(/^(.+):(\d+)$/);
  if (portMatch?.[1] && isValidIpv4(portMatch[1])) {
    normalized = portMatch[1];
  }

  const ipv4Mapped = normalized.match(IPV4_MAPPED_REGEX);
  if (ipv4Mapped?.[1]) {
    normalized = ipv4Mapped[1];
  }

  return normalized.toLowerCase();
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
  return `${DEFAULT_KEY_PREFIX}${normalizeIp(ctx.ip || '127.0.0.1')}`;
}

/**
 * Convert IPv4 address to 32-bit integer for CIDR matching without array allocations.
 */
export function ipv4ToInt(ip: string): number {
  let acc = 0;
  let octet = 0;
  const len = ip.length;
  for (let i = 0; i < len; i++) {
    const c = ip.charCodeAt(i);
    if (c === 46) {
      acc = (acc << 8) + octet;
      octet = 0;
    } else {
      octet = octet * 10 + (c - 48);
    }
  }
  return ((acc << 8) + octet) >>> 0;
}

/**
 * Check if IPv4 is in precompiled CIDR range
 */
export function isIpv4IntInCidr(ipInt: number, networkInt: number, mask: number): boolean {
  return ((ipInt & mask) >>> 0) === networkInt;
}

/**
 * Check if IPv4 is in CIDR range
 */
function isIpv4InCidr(ip: string, cidr: string, prefix: number): boolean {
  const ipInt = ipv4ToInt(ip);
  const cidrInt = ipv4ToInt(cidr);
  const mask = prefix === 0 ? 0 : (~0 << (CIDR_MAX_IPV4 - prefix)) >>> 0;

  return (ipInt & mask) === (cidrInt & mask);
}

/**
 * Expand an IPv6 address to an array of 8 uint16 groups
 */
export function expandIpv6(ip: string): number[] {
  // Handle IPv4-mapped IPv6
  if (ip.toLowerCase().startsWith('::ffff:') && ip.includes('.')) {
    const v4Parts = ip.slice(7).split('.').map(Number);
    if (v4Parts.length !== 4) return [];
    return [0, 0, 0, 0, 0, 0xffff, (v4Parts[0] << 8) | v4Parts[1], (v4Parts[2] << 8) | v4Parts[3]];
  }

  const parts = ip.split('::');
  let groups: number[];

  if (parts.length === 2) {
    const left = parts[0] ? parts[0].split(':').map((h) => parseInt(h, 16)) : [];
    const right = parts[1] ? parts[1].split(':').map((h) => parseInt(h, 16)) : [];
    const fill = 8 - left.length - right.length;
    if (fill < 0) return [];
    groups = [...left, ...(Array(fill).fill(0) as number[]), ...right];
  } else if (parts.length === 1) {
    groups = ip.split(':').map((h) => parseInt(h, 16));
  } else {
    return [];
  }

  if (groups.length !== 8) return [];
  if (groups.some((g) => isNaN(g) || g < 0 || g > 0xffff)) return [];

  return groups;
}

/**
 * Check if IPv6 is in precompiled CIDR range
 */
export function isIpv6InCompiledCidr(ip: string, cidrGroups: readonly number[], prefix: number): boolean {
  const ipGroups = expandIpv6(ip);
  if (ipGroups.length !== 8 || cidrGroups.length !== 8) return false;

  let bitsRemaining = prefix;
  for (let i = 0; i < 8 && bitsRemaining > 0; i++) {
    const bits = bitsRemaining < 16 ? bitsRemaining : 16;
    const mask = bits === 16 ? 0xffff : (0xffff << (16 - bits)) & 0xffff;
    if ((ipGroups[i]! & mask) !== (cidrGroups[i]! & mask)) return false;
    bitsRemaining -= bits;
  }
  return true;
}

/**
 * Check if IPv6 is in CIDR range
 */
function isIpv6InCidr(ip: string, cidr: string, prefix: number): boolean {
  const ipGroups = expandIpv6(ip);
  const cidrGroups = expandIpv6(cidr);

  if (ipGroups.length !== 8 || cidrGroups.length !== 8) return false;

  let bitsRemaining = prefix;
  for (let i = 0; i < 8 && bitsRemaining > 0; i++) {
    const bits = Math.min(16, bitsRemaining);
    const mask = bits === 16 ? 0xffff : (0xffff << (16 - bits)) & 0xffff;
    if ((ipGroups[i] & mask) !== (cidrGroups[i] & mask)) return false;
    bitsRemaining -= bits;
  }
  return true;
}

/**
 * Parse CIDR notation and extract IP and prefix
 */
export function parseCidr(entry: string): { ip: string; prefix: number } | null {
  const match = entry.match(CIDR_PATTERN);
  if (!match?.[1] || !match[2]) return null;

  const ip = match[1];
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

  return list.some((entry) => {
    // Check for CIDR notation
    const cidr = parseCidr(entry);
    if (cidr) {
      if (isValidIpv4(normalizedIp) && isValidIpv4(cidr.ip)) {
        return isIpv4InCidr(normalizedIp, cidr.ip, cidr.prefix);
      }
      if (isValidIpv6(normalizedIp) && isValidIpv6(cidr.ip)) {
        return isIpv6InCidr(normalizedIp, cidr.ip, cidr.prefix);
      }
      return false;
    }

    // Exact match
    return normalizeIp(entry) === normalizedIp;
  });
}
