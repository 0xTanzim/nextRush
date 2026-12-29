import type { Context, ProxyTrust } from '@nextrush/types';
import { isTrustedPeer } from '@nextrush/runtime/core';
import { UnsupportedExpressApiError } from './errors';
import { isUnsupportedRequestApi, REQUEST_OVERLAY } from './surface';
import { isSafeStateKey, projectState, readState } from './state';
import type { ExpressCompatOptions } from './types';

interface NodeReq {
  method?: string;
  url?: string;
  headers?: Record<string, unknown>;
  socket?: { encrypted?: boolean; remoteAddress?: string };
  on?: unknown;
  [key: string]: unknown;
}

function parseHostname(host: string): string {
  const trimmed = host.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    return closeIdx === -1 ? trimmed : trimmed.slice(0, closeIdx + 1);
  }
  const firstColon = trimmed.indexOf(':');
  if (firstColon === -1) return trimmed;
  if (firstColon !== trimmed.lastIndexOf(':')) return trimmed;
  const port = trimmed.slice(firstColon + 1);
  return /^\d+$/.test(port) ? trimmed.slice(0, firstColon) : trimmed;
}

function isProxyConnectionTrusted(req: NodeReq, trust: ProxyTrust): boolean {
  if (trust === false) return false;
  if (typeof trust === 'number') {
    return Number.isInteger(trust) && trust >= 1;
  }
  if (Array.isArray(trust) && trust.length > 0) {
    const peer = req.socket?.remoteAddress;
    return typeof peer === 'string' && isTrustedPeer(peer, trust);
  }
  return false;
}

function getHeaderString(ctx: Context, field: string): string | undefined {
  const direct = ctx.get(field);
  if (typeof direct === 'string') return direct;
  const raw = ctx.headers[field];
  if (Array.isArray(raw) && raw.length > 0) return raw.join(', ');
  return typeof raw === 'string' ? raw : undefined;
}

function readTrustedForwardedHop(
  raw: string | undefined,
  trust: ProxyTrust
): string | undefined {
  if (raw === undefined) return undefined;
  const targetHop = typeof trust === 'number' ? trust : 1;
  let end = raw.length;
  let hop = 1;
  while (end >= 0) {
    const comma = end === 0 ? -1 : raw.lastIndexOf(',', end - 1);
    let s = comma + 1;
    let e = end;
    while (s < e && raw.charCodeAt(s) <= 0x20) s++;
    while (e > s && raw.charCodeAt(e - 1) <= 0x20) e--;
    if (s === e) return undefined;
    if (hop === targetHop) return raw.slice(s, e);
    if (comma === -1) break;
    end = comma;
    hop++;
  }
  return undefined;
}

function isValidPortStr(port: string): boolean {
  if (port.length === 0 || port.length > 5) return false;
  let num = 0;
  for (let i = 0; i < port.length; i++) {
    const code = port.charCodeAt(i);
    if (code < 0x30 || code > 0x39) return false;
    num = num * 10 + (code - 0x30);
  }
  return num <= 65_535;
}

function isSafeForwardedHost(value: string): boolean {
  if (value.length === 0 || value.length > 255) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x20 ||
      code === 0x7f ||
      code === 0x2f ||
      code === 0x5c ||
      code === 0x40 ||
      code === 0x3f ||
      code === 0x23 ||
      code === 0x3b
    ) {
      return false;
    }
  }
  if (value.startsWith('[')) {
    const closeBracket = value.indexOf(']');
    if (closeBracket <= 1) return false;
    if (closeBracket === value.length - 1) return true;
    if (value.charCodeAt(closeBracket + 1) !== 0x3a) return false;
    return isValidPortStr(value.slice(closeBracket + 2));
  }
  const firstColon = value.indexOf(':');
  if (firstColon !== -1 && firstColon === value.lastIndexOf(':')) {
    return firstColon > 0 && isValidPortStr(value.slice(firstColon + 1));
  }
  return true;
}

function hostname(ctx: Context, req: NodeReq, trust: ProxyTrust): string | undefined {
  if (isProxyConnectionTrusted(req, trust)) {
    const forwarded = readTrustedForwardedHop(getHeaderString(ctx, 'x-forwarded-host'), trust);
    if (forwarded !== undefined && isSafeForwardedHost(forwarded)) {
      return parseHostname(forwarded);
    }
  }
  const host = ctx.get('Host');
  if (host === undefined) return undefined;
  return parseHostname(host);
}

function protocol(ctx: Context, req: NodeReq, trust: ProxyTrust): 'http' | 'https' {
  if (isProxyConnectionTrusted(req, trust)) {
    const forwarded = readTrustedForwardedHop(
      getHeaderString(ctx, 'x-forwarded-proto'),
      trust
    )?.toLowerCase();
    if (forwarded === 'https' || forwarded === 'http') return forwarded;
  }
  return req.socket?.encrypted === true ? 'https' : 'http';
}

export function createRequestProxy(
  ctx: Context,
  rawReq: NodeReq,
  options?: ExpressCompatOptions
): unknown {
  const target = rawReq as Record<string | symbol, unknown>;
  const trust: ProxyTrust = options?.proxy ?? options?.trustProxy ?? false;

  const reqGet = (field: string): string | undefined => ctx.get(field);

  return new Proxy(target, {
    get(_t, key: string | symbol, receiver) {
      switch (key) {
        case 'method':
          return ctx.method;
        case 'url':
        case 'originalUrl':
          return ctx.url;
        case 'path':
          return ctx.path;
        case 'query':
          return ctx.query;
        case 'params':
          return ctx.params;
        case 'headers':
          return ctx.headers;
        case 'body':
          return ctx.body;
        case 'ip':
          return ctx.ip;
        case 'protocol':
          return protocol(ctx, rawReq, trust);
        case 'secure':
          return protocol(ctx, rawReq, trust) === 'https';
        case 'hostname':
          return hostname(ctx, rawReq, trust);
        case 'cookies': {
          const stateCookies = readState(ctx, 'cookies');
          if (stateCookies !== undefined) return stateCookies;
          const cap = ctx.cookies as { all?: () => Record<string, string> } | undefined;
          return cap !== undefined && typeof cap.all === 'function' ? cap.all() : undefined;
        }
        case 'get':
          return reqGet;
        default:
          break;
      }

      if (isUnsupportedRequestApi(key)) {
        throw new UnsupportedExpressApiError(String(key));
      }

      if (Reflect.has(target, key)) {
        return Reflect.get(target, key, receiver);
      }

      return readState(ctx, key);
    },

    set(_t, key: string | symbol, value: unknown, receiver): boolean {
      if (!isSafeStateKey(key)) {
        return true;
      }

      switch (key) {
        case 'body':
          ctx.body = value;
          return true;
        case 'cookies':
          return projectState(ctx, key, value);
        default:
          break;
      }

      if (isUnsupportedRequestApi(key)) {
        throw new UnsupportedExpressApiError(String(key));
      }

      if (Reflect.has(target, key)) {
        return Reflect.set(target, key, value, receiver);
      }

      projectState(ctx, key, value);
      return true;
    },

    has(_t, key: string | symbol): boolean {
      if (REQUEST_OVERLAY.has(key)) return true;
      if (Reflect.has(target, key)) return true;
      return isSafeStateKey(key) && key in (ctx.state as Record<string | symbol, unknown>);
    },

    ownKeys(_t): (string | symbol)[] {
      return Reflect.ownKeys(target);
    },

    getPrototypeOf(_t): object | null {
      return Object.getPrototypeOf(target) as object | null;
    },

    setPrototypeOf(): boolean {
      return false;
    },

    defineProperty(_t, key: string | symbol, desc: PropertyDescriptor): boolean {
      if (!isSafeStateKey(key)) {
        return false;
      }
      if (isUnsupportedRequestApi(key)) {
        throw new UnsupportedExpressApiError(String(key));
      }
      switch (key) {
        case 'body':
          ctx.body = desc.value;
          return true;
        case 'cookies':
          return projectState(ctx, key, desc.value);
        default:
          break;
      }
      return Reflect.defineProperty(target, key, desc);
    },
  });
}
