import { NextRushError } from '@nextrush/errors';
import type { IncomingMessage } from 'node:http';
import { escapeRegex, type WebSocketOptions } from './types';

export interface OriginPolicy {
  readonly hasExplicitAllowlist: boolean;
  readonly allowAllOrigins: boolean;
  readonly exactOrigins: ReadonlySet<string>;
  readonly singleWildcardOrigins: readonly [prefix: string, suffix: string][];
  readonly wildcardOriginRegexes: readonly RegExp[];
}

export interface UpgradeDenial {
  readonly ok: false;
  readonly status: 400 | 401 | 403 | 404 | 500 | 503;
  readonly reason: string;
  readonly wsCloseCode: 1008 | 1011 | 1013;
}

export interface UpgradeApproval {
  readonly ok: true;
  readonly path: string;
  readonly request: IncomingMessage;
}

export type UpgradeGateResult = UpgradeApproval | UpgradeDenial;

export type VerifyClientResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: 401 | 500;
      readonly reason: string;
      readonly wsCloseCode: 1008 | 1011;
      readonly error?: unknown;
      readonly asyncUnsupported?: boolean;
    };

export type RawUpgradeRequest =
  | Request
  | IncomingMessage
  | { url?: string; headers?: Headers | Record<string, string | string[] | undefined> };

export function validateMaxPayload(maxPayload: number): number {
  if (typeof maxPayload !== 'number' || !Number.isSafeInteger(maxPayload) || maxPayload <= 0) {
    throw new NextRushError(
      `Invalid WebSocket maxPayload: expected a positive safe integer, received ${String(maxPayload)}`,
      {
        status: 400,
        code: 'WS_INVALID_OPTIONS',
        fix: 'Pass a positive finite maxPayload in bytes (default: 1048576 / 1 MiB).',
      },
    );
  }
  return maxPayload;
}

export function readUpgradeHeader(
  headers: Headers | Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === 'function') {
    const val = (headers as Headers).get(name);
    return val ?? undefined;
  }
  const rec = headers as Record<string, string | string[] | undefined>;
  const lower = name.toLowerCase();
  let val = rec[name] ?? rec[lower];
  if (val === undefined) {
    for (const key in rec) {
      if (!Object.hasOwn(rec, key)) continue;
      if (key.toLowerCase() === lower) {
        val = rec[key];
        break;
      }
    }
  }
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return undefined;
}

export function normalizeIncomingRequest(request: RawUpgradeRequest): IncomingMessage {
  if (typeof Request !== 'undefined' && request instanceof Request) {
    const headersObj: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      headersObj[k.toLowerCase()] = v;
    });
    return {
      url: request.url,
      headers: headersObj,
      method: request.method,
    } as unknown as IncomingMessage;
  }
  const req = request as {
    url?: string;
    headers?: Headers | Record<string, string | string[] | undefined>;
  };
  if (req.headers && typeof (req.headers as Headers).forEach === 'function') {
    const headersObj: Record<string, string> = {};
    (req.headers as Headers).forEach((v, k) => {
      headersObj[k.toLowerCase()] = v;
    });
    return { ...req, headers: headersObj } as unknown as IncomingMessage;
  }
  return request as IncomingMessage;
}

export function parseUpgradePath(rawUrl: string | undefined, host: string | undefined): string | null {
  const target = rawUrl ?? '/';
  for (let i = 0; i < target.length; i++) {
    const code = target.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x5c) return null;
  }
  if (target.charCodeAt(0) === 0x2f) {
    if (target.charCodeAt(1) === 0x2f) return null;
    const queryStart = target.indexOf('?');
    const hashStart = target.indexOf('#');
    const cut =
      queryStart < 0 ? hashStart : hashStart < 0 ? queryStart : Math.min(queryStart, hashStart);
    const path = cut < 0 ? target : target.slice(0, cut);
    let needsUrlNorm = false;
    for (let i = 0; i < path.length; i++) {
      const code = path.charCodeAt(i);
      if (
        code === 0x20 ||
        code === 0x25 ||
        code >= 0x80 ||
        (code === 0x2e && i > 0 && path.charCodeAt(i - 1) === 0x2f)
      ) {
        needsUrlNorm = true;
        break;
      }
    }
    if (!needsUrlNorm) return path;
    try {
      return new URL(target, 'http://localhost').pathname;
    } catch {
      return null;
    }
  }
  try {
    if (target.startsWith('http://') || target.startsWith('https://')) {
      return new URL(target).pathname;
    }
    const safeHost = typeof host === 'string' && host.length > 0 ? host : 'localhost';
    return new URL(target, `http://${safeHost}`).pathname;
  } catch {
    return null;
  }
}

export function pathMatches(pattern: string, path: string): boolean {
  if (pattern === path) return true;
  if (pattern === '*' || pattern === '/*') return true;

  if (pattern.includes(':')) {
    const patternParts = pattern.split('/');
    const pathParts = path.split('/');

    if (patternParts.length !== pathParts.length) return false;

    return patternParts.every((part, i) => {
      if (part.startsWith(':')) return true;
      return part === pathParts[i];
    });
  }

  if (pattern.endsWith('*')) {
    const prefix = pattern.slice(0, -1);
    return path.startsWith(prefix);
  }

  return false;
}

export function compileOriginPolicy(allowedOrigins: readonly string[]): OriginPolicy {
  let allowAll = false;
  const exact = new Set<string>();
  const singleWildcards: [string, string][] = [];
  const regexes: RegExp[] = [];

  for (const allowed of allowedOrigins) {
    if (allowed === '*') {
      allowAll = true;
    } else {
      const starIdx = allowed.indexOf('*');
      if (starIdx !== -1) {
        if (!allowed.includes('*', starIdx + 1)) {
          singleWildcards.push([allowed.slice(0, starIdx), allowed.slice(starIdx + 1)]);
        } else {
          const escaped = escapeRegex(allowed).replace(/\\\*/g, '[^/?#@:\\s]+');
          regexes.push(new RegExp('^' + escaped + '$'));
        }
      } else {
        exact.add(allowed);
      }
    }
  }

  return {
    hasExplicitAllowlist: allowedOrigins.length > 0,
    allowAllOrigins: allowAll,
    exactOrigins: exact,
    singleWildcardOrigins: singleWildcards,
    wildcardOriginRegexes: regexes,
  };
}

function isSameOrigin(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  const normalizedHost = host.trim().toLowerCase();
  if (normalizedHost.length === 0) return false;
  let parsed: URL;
  let expected: URL;
  try {
    parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const defaultPort = parsed.protocol === 'https:' ? ':443' : ':80';
    if (parsed.origin !== origin && `${parsed.origin}${defaultPort}` !== origin) return false;
    expected = new URL(`${parsed.protocol}//${normalizedHost}`);
  } catch {
    return false;
  }
  return parsed.host.toLowerCase() === expected.host.toLowerCase();
}

function readEffectiveHost(request: IncomingMessage): string | undefined {
  const headerHost = readUpgradeHeader(request.headers, 'host');
  if (headerHost) return headerHost;
  const rawUrl = request.url;
  if (typeof rawUrl === 'string' && (rawUrl.startsWith('http://') || rawUrl.startsWith('https://'))) {
    try {
      return new URL(rawUrl).host;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function verifyOrigin(policy: OriginPolicy, request: IncomingMessage): boolean {
  if (policy.allowAllOrigins) return true;

  const origin = readUpgradeHeader(request.headers, 'origin');
  if (!policy.hasExplicitAllowlist) {
    if (!origin) return true;
    return isSameOrigin(origin, readEffectiveHost(request));
  }

  if (!origin) return false;
  if (policy.exactOrigins.has(origin)) return true;

  if (policy.singleWildcardOrigins.length === 0 && policy.wildcardOriginRegexes.length === 0) {
    return false;
  }
  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(origin).origin;
  } catch {
    return false;
  }
  if (parsedOrigin !== origin) return false;

  for (const [prefix, suffix] of policy.singleWildcardOrigins) {
    if (
      origin.length > prefix.length + suffix.length &&
      origin.startsWith(prefix) &&
      origin.endsWith(suffix)
    ) {
      let valid = true;
      const end = origin.length - suffix.length;
      for (let j = prefix.length; j < end; j++) {
        const ch = origin.charCodeAt(j);
        if (ch <= 0x20 || ch === 0x2f || ch === 0x3f || ch === 0x23 || ch === 0x40 || ch === 0x3a) {
          valid = false;
          break;
        }
      }
      if (valid) return true;
    }
  }
  for (const regex of policy.wildcardOriginRegexes) {
    if (regex.test(origin)) return true;
  }
  return false;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  );
}

export class UpgradeGate {
  readonly originPolicy: OriginPolicy;
  private readonly configuredPaths: readonly string[];
  private readonly maxConnections: number;
  private readonly verifyClientFn?: WebSocketOptions['verifyClient'];

  constructor(options: {
    allowedOrigins: readonly string[];
    path: string | string[];
    maxConnections: number;
    verifyClient?: WebSocketOptions['verifyClient'];
  }) {
    this.originPolicy = compileOriginPolicy(options.allowedOrigins);
    this.configuredPaths = Array.isArray(options.path) ? options.path : [options.path];
    this.maxConnections = options.maxConnections;
    this.verifyClientFn = options.verifyClient;
  }

  get hasVerifyClient(): boolean {
    return this.verifyClientFn !== undefined;
  }

  verifyOrigin(request: IncomingMessage): boolean {
    return verifyOrigin(this.originPolicy, request);
  }

  matchPath(requestPath: string, routePaths: Iterable<string>): boolean {
    for (const routePath of routePaths) {
      if (pathMatches(routePath, requestPath)) return true;
    }
    return this.configuredPaths.some((p) => pathMatches(p, requestPath));
  }

  evaluatePreCheck(
    rawRequest: RawUpgradeRequest,
    routePaths: Iterable<string>,
    activeAndPending: number,
  ): UpgradeGateResult {
    const request = normalizeIncomingRequest(rawRequest);
    const path = parseUpgradePath(request.url, readUpgradeHeader(request.headers, 'host'));
    if (path === null) {
      return { ok: false, status: 400, reason: 'Bad Request', wsCloseCode: 1008 };
    }
    if (!this.matchPath(path, routePaths)) {
      return { ok: false, status: 404, reason: 'Not Found', wsCloseCode: 1008 };
    }
    if (!this.verifyOrigin(request)) {
      return { ok: false, status: 403, reason: 'Forbidden', wsCloseCode: 1008 };
    }
    if (this.maxConnections > 0 && activeAndPending >= this.maxConnections) {
      return { ok: false, status: 503, reason: 'Service Unavailable', wsCloseCode: 1013 };
    }
    return { ok: true, path, request };
  }

  evaluateVerifyClient(request: IncomingMessage): VerifyClientResult | Promise<VerifyClientResult> {
    if (!this.verifyClientFn) return { ok: true };
    let result: boolean | Promise<boolean>;
    try {
      result = this.verifyClientFn(request);
    } catch (err: unknown) {
      return {
        ok: false,
        status: 500,
        reason: 'Internal Server Error',
        wsCloseCode: 1011,
        error: err,
      };
    }
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (allowed): VerifyClientResult =>
          allowed
            ? { ok: true }
            : { ok: false, status: 401, reason: 'Unauthorized', wsCloseCode: 1008 },
        (err: unknown): VerifyClientResult => ({
          ok: false,
          status: 500,
          reason: 'Internal Server Error',
          wsCloseCode: 1011,
          error: err,
        }),
      );
    }
    return result
      ? { ok: true }
      : { ok: false, status: 401, reason: 'Unauthorized', wsCloseCode: 1008 };
  }

  evaluateVerifyClientSync(request: IncomingMessage): VerifyClientResult {
    if (!this.verifyClientFn) return { ok: true };
    let result: boolean | Promise<boolean>;
    try {
      result = this.verifyClientFn(request);
    } catch (err: unknown) {
      return {
        ok: false,
        status: 500,
        reason: 'Internal Server Error',
        wsCloseCode: 1011,
        error: err,
      };
    }
    if (isThenable(result)) {
      void Promise.resolve(result).catch(() => undefined);
      return {
        ok: false,
        status: 500,
        reason: 'Internal Server Error',
        wsCloseCode: 1011,
        asyncUnsupported: true,
        error: new NextRushError(
          'Async verifyClient is not supported in synchronous handleUpgradeWeb().',
          {
            status: 500,
            code: 'WS_ASYNC_VERIFY_UNSUPPORTED',
          },
        ),
      };
    }
    return result
      ? { ok: true }
      : { ok: false, status: 401, reason: 'Unauthorized', wsCloseCode: 1008 };
  }
}
