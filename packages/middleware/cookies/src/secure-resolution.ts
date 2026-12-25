import { parseIpv4Int, parseIpv6Groups } from '@nextrush/http-codec/net';
import type { Context } from '@nextrush/types';
import type { CookieOptions } from './types.js';

function isLoopbackIp(ip: string): boolean {
  // Reject zone IDs and brackets before parsing because parseIpv6Groups strips both.
  if (ip.length === 0 || ip.includes('%') || ip.includes('[') || ip.includes(']')) {
    return false;
  }

  const v4 = parseIpv4Int(ip);
  if (v4 !== undefined) {
    return (v4 >>> 24) === 127;
  }

  if (!ip.includes(':')) return false;
  const groups = parseIpv6Groups(ip);
  if (groups === undefined) return false;

  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0
  ) {
    const g6 = groups[6];
    if (groups[5] === 0 && g6 === 0 && groups[7] === 1) return true;
    if (groups[5] === 0xffff && g6 !== undefined && (g6 >>> 8) === 127) return true;
  }

  return false;
}

function isTransportEncrypted(ctx: Context): boolean {
  const req = (ctx.raw as { req?: unknown } | undefined)?.req as
    | { socket?: { encrypted?: boolean }; encrypted?: boolean }
    | undefined;
  if (!req) return false;
  return req.socket?.encrypted === true || req.encrypted === true;
}

function hasTrustedForwardedHttps(ctx: Context, trustProxy: boolean): boolean {
  if (!trustProxy) return false;
  const header = ctx.get('x-forwarded-proto') ?? ctx.headers['x-forwarded-proto'];
  const value = Array.isArray(header) ? header[header.length - 1] : header;
  if (typeof value !== 'string') return false;
  const comma = value.lastIndexOf(',');
  const rightmost = comma === -1 ? value : value.slice(comma + 1);
  return rightmost.trim().toLowerCase() === 'https';
}

function resolveAutoSecure(ctx: Context, trustProxy: boolean): boolean {
  if (isTransportEncrypted(ctx)) return true;
  if (hasTrustedForwardedHttps(ctx, trustProxy)) return true;
  if (isLoopbackIp(ctx.ip)) return false;
  return true;
}

export function resolveSecureOption(
  ctx: Context,
  cookieOptions: CookieOptions,
  trustProxy: boolean
): boolean {
  const requested = cookieOptions.secure ?? 'auto';
  if (requested === 'auto') {
    return resolveAutoSecure(ctx, trustProxy);
  }
  return requested;
}
