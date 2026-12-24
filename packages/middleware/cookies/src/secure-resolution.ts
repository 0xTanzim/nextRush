import type { Context } from '@nextrush/types';
import type { CookieOptions } from './types.js';

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLoopbackIp(ip: string): boolean {
  return LOOPBACK_IPS.has(ip);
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
