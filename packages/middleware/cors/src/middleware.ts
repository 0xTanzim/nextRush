/**
 * @nextrush/cors - Core middleware implementation
 *
 * Enterprise-grade CORS middleware with comprehensive security features.
 * Implements all OWASP recommendations and modern security standards.
 *
 * @packageDocumentation
 */

import type { Context, Middleware, Next } from '@nextrush/types';
import { RESOLVED_PROMISE, SECURITY_AUDIT, type SecurityAuditVerdict } from '@nextrush/types';
import {
  CORS_HEADERS,
  DEFAULT_ALLOWED_HEADERS,
  DEFAULT_METHODS,
  PREFLIGHT_INDICATORS,
  VARY_HEADER,
} from './constants.js';
import {
  appendPreflightVary,
  appendVary,
  intersectRequestedHeaders,
  normalizeHeaders,
  VARY_SLOT,
} from './headers.js';

const SET_TRUSTED_HEADERS = Symbol.for('nr.th');
const CTL_RE = /[\x00-\x08\x0a-\x1f\x7f]/;
type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number
) => void;

function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}

const BATCH_ORIGIN_NAMES: readonly string[] = [VARY_HEADER, CORS_HEADERS.allowOrigin];
const BATCH_ORIGIN_MASK = hdrBit(VARY_HEADER) | hdrBit(CORS_HEADERS.allowOrigin);
const WILDCARD_BATCH_VALUES: readonly string[] = ['Origin', '*'];
import type { CorsContext, CorsOptions } from './types.js';
import { isOriginAllowed, isOriginAllowedSync } from './validation.js';
import { isRegexSafe, securityWarning } from './security.js';

/**
 * Create CORS middleware with comprehensive security features.
 *
 * @param options - CORS configuration
 * @returns Middleware function
 *
 * @security This middleware implements:
 * - Null origin attack protection
 * - Regex ReDoS mitigation
 * - Credential+wildcard validation
 * - Private Network Access (PNA) support
 * - Origin format validation
 *
 * @example
 * ```typescript
 * import { cors } from '@nextrush/cors';
 *
 * // Simple usage
 * app.use(cors({ origin: 'https://example.com' }));
 *
 * // Multiple origins with credentials
 * app.use(cors({
 *   origin: ['https://app.example.com', 'https://admin.example.com'],
 *   credentials: true,
 *   exposedHeaders: ['X-Request-Id']
 * }));
 *
 * // Dynamic validation
 * app.use(cors({
 *   origin: async (origin, ctx) => {
 *     const allowed = await db.getAllowedOrigins();
 *     return allowed.includes(origin);
 *   },
 *   credentials: true
 * }));
 * ```
 */
export function cors(options: CorsOptions = {}): Middleware {
  const {
    origin: allowedOrigin = false,
    methods = DEFAULT_METHODS,
    allowedHeaders,
    exposedHeaders,
    credentials = false,
    maxAge,
    preflightContinue = false,
    optionsSuccessStatus = 204,
    privateNetworkAccess = false,
    blockNullOrigin = true,
  } = options;

  // Security validation at configuration time
  if (credentials && allowedOrigin === '*') {
    throw new Error(
      '[@nextrush/cors] Security Error: Cannot use credentials=true with origin="*". ' +
        'This would allow any site to make credentialed requests. ' +
        'Use an explicit origin or array of origins instead.'
    );
  }

  // The reflect+credentials condition is audited by the boot-time
  // security-boundaries mechanism (task 8.2, see `auditVerdict` below) —
  // that is the one enforcement path for this condition; a duplicate
  // dev-console `securityWarning()` call here would be the second parallel
  // mechanism task 8.2 folds away.

  if (
    maxAge !== undefined &&
    (typeof maxAge !== 'number' || maxAge < 0 || !Number.isFinite(maxAge))
  ) {
    throw new Error(
      `[@nextrush/cors] Invalid maxAge: ${String(maxAge)}. Must be a non-negative finite number.`
    );
  }

  const normalizedMethods = Array.isArray(methods) ? methods.join(',') : methods;
  const normalizedAllowedHeaders = normalizeHeaders(allowedHeaders);
  const normalizedExposedHeaders = normalizeHeaders(exposedHeaders);
  const defaultAllowlist = credentials
    ? [...DEFAULT_ALLOWED_HEADERS, 'Authorization']
    : DEFAULT_ALLOWED_HEADERS;
  const defaultAllowlistLower = defaultAllowlist.map((h) => h.toLowerCase());
  const maxAgeHeader = maxAge !== undefined ? String(maxAge) : undefined;
  const isFunctionOrigin = typeof allowedOrigin === 'function';
  const allowedOriginSet = Array.isArray(allowedOrigin) ? new Set(allowedOrigin) : undefined;
  const isRegExpOrigin = allowedOrigin instanceof RegExp;
  const isWildcardOrigin = allowedOrigin === '*';
  const isReflectAllOrigin = allowedOrigin === true;
  const isStaticStringOrigin = typeof allowedOrigin === 'string' && !isWildcardOrigin;
  const staticBatchValues =
    isStaticStringOrigin && !CTL_RE.test(allowedOrigin) && allowedOrigin.trim() === allowedOrigin
      ? (['Origin', allowedOrigin] as const)
      : undefined;
  const canBatchSimpleOrigin = !credentials && !normalizedExposedHeaders;
  let currVerified = new Set<string>();
  let prevVerified = new Set<string>();
  const VERIFIED_ORIGIN_CACHE_MAX = 256;

  function isCachedVerified(origin: string): boolean {
    return currVerified.has(origin) || prevVerified.has(origin);
  }

  function addCachedVerified(origin: string): void {
    if (currVerified.size >= VERIFIED_ORIGIN_CACHE_MAX) {
      prevVerified = currVerified;
      currVerified = new Set<string>();
    }
    currVerified.add(origin);
  }

  if (isRegExpOrigin && !isRegexSafe(allowedOrigin)) {
    securityWarning('Potentially unsafe regex pattern for origin validation', {
      pattern: allowedOrigin.source,
    });
  }

  /**
   * Boot-time verdict for the reflected-origin-plus-credentials
   * misconfiguration (task 8.1/8.2): `securityWarning()` already logs this in
   * development, but that warning is a no-op in production — where a
   * silent, always-credentialed CORS reflection is exploitable. The boot
   * audit is the one mechanism that enforces this in production; this
   * function is that mechanism's sole input for `cors()`, not a second one.
   */
  function auditVerdict(): SecurityAuditVerdict {
    if (credentials && allowedOrigin === true) {
      return {
        level: 'throw',
        message:
          'cors({ origin: true, credentials: true }) reflects any origin while allowing ' +
          'credentialed requests — any site can read authenticated responses. Use an ' +
          'explicit origin allowlist, or drop credentials: true.',
      };
    }
    return { level: 'ok' };
  }

  function applyOriginHeadersAndCheckShortCircuit(
    ctx: Context,
    allowedOriginValue: string
  ): boolean {
    ctx.set(CORS_HEADERS.allowOrigin, allowedOriginValue);

    if (credentials) {
      ctx.set(CORS_HEADERS.allowCredentials, 'true');
    }

    if (normalizedExposedHeaders) {
      ctx.set(CORS_HEADERS.exposeHeaders, normalizedExposedHeaders);
    }

    const isPreflight = ctx.method === 'OPTIONS' && ctx.get(PREFLIGHT_INDICATORS.method);
    if (!isPreflight) {
      return false;
    }

    appendPreflightVary(ctx);

    ctx.set(CORS_HEADERS.allowMethods, normalizedMethods);

    const requestHeaders = ctx.get(PREFLIGHT_INDICATORS.headers);
    const headersToAllow =
      normalizedAllowedHeaders ??
      intersectRequestedHeaders(requestHeaders, defaultAllowlist, defaultAllowlistLower);
    if (headersToAllow) {
      ctx.set(CORS_HEADERS.allowHeaders, headersToAllow);
    }

    if (maxAgeHeader !== undefined) {
      ctx.set(CORS_HEADERS.maxAge, maxAgeHeader);
    }

    if (privateNetworkAccess && ctx.get(PREFLIGHT_INDICATORS.privateNetwork)) {
      ctx.set(CORS_HEADERS.allowPrivateNetwork, 'true');
    }

    if (!preflightContinue) {
      ctx.status = optionsSuccessStatus;
      ctx.set('Content-Length', '0');
      ctx.body = '';
      return true;
    }

    return false;
  }

  async function continueWithAsyncOrigin(
    ctx: Context,
    requestOrigin: string,
    next?: Next
  ): Promise<void> {
    const corsContext: CorsContext = {
      method: ctx.method,
      path: ctx.path,
      get: (header: string) => ctx.get(header),
      headers: ctx.headers,
    };

    const allowedOriginValue = await isOriginAllowed(
      requestOrigin,
      allowedOrigin,
      corsContext,
      blockNullOrigin
    );

    if (allowedOriginValue && applyOriginHeadersAndCheckShortCircuit(ctx, allowedOriginValue)) {
      return;
    }

    if (next) await next();
    else await ctx.next();
  }

  // WHY: Static CORS policies settle synchronously with 0 async frames and 0 CorsContext
  // object allocations; dynamic callback origins enter `continueWithAsyncOrigin`.
  const middleware: Middleware = function corsMiddleware(ctx: Context, next?: Next): Promise<void> {
    const requestOrigin = ctx.get('origin');

    if (!requestOrigin) {
      appendVary(ctx, 'Origin');
      return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
    }

    if (isFunctionOrigin) {
      appendVary(ctx, 'Origin');
      return continueWithAsyncOrigin(ctx, requestOrigin, next);
    }

    if (isStaticStringOrigin) {
      const allowed =
        requestOrigin === allowedOrigin && (requestOrigin !== 'null' || !blockNullOrigin);
      if (
        allowed &&
        canBatchSimpleOrigin &&
        staticBatchValues !== undefined &&
        ctx.method !== 'OPTIONS' &&
        (ctx as unknown as Record<symbol, unknown>)[VARY_SLOT] === undefined
      ) {
        const batch = (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[
          SET_TRUSTED_HEADERS
        ];
        if (batch !== undefined) {
          (ctx as unknown as Record<symbol, unknown>)[VARY_SLOT] = 'Origin';
          batch.call(ctx, BATCH_ORIGIN_NAMES, staticBatchValues, BATCH_ORIGIN_MASK);
          return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
        }
      }
      appendVary(ctx, 'Origin');
      if (allowed && applyOriginHeadersAndCheckShortCircuit(ctx, allowedOrigin)) {
        return RESOLVED_PROMISE;
      }
      return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
    }

    if (isWildcardOrigin) {
      const allowed = requestOrigin !== 'null' || !blockNullOrigin;
      if (
        allowed &&
        canBatchSimpleOrigin &&
        ctx.method !== 'OPTIONS' &&
        (ctx as unknown as Record<symbol, unknown>)[VARY_SLOT] === undefined
      ) {
        const batch = (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[
          SET_TRUSTED_HEADERS
        ];
        if (batch !== undefined) {
          (ctx as unknown as Record<symbol, unknown>)[VARY_SLOT] = 'Origin';
          batch.call(ctx, BATCH_ORIGIN_NAMES, WILDCARD_BATCH_VALUES, BATCH_ORIGIN_MASK);
          return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
        }
      }
      appendVary(ctx, 'Origin');
      if (allowed && applyOriginHeadersAndCheckShortCircuit(ctx, '*')) {
        return RESOLVED_PROMISE;
      }
      return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
    }

    appendVary(ctx, 'Origin');

    let allowedOriginValue: string | false;
    if (requestOrigin !== 'null' && isCachedVerified(requestOrigin)) {
      if (
        isReflectAllOrigin ||
        (allowedOriginSet !== undefined && allowedOriginSet.has(requestOrigin)) ||
        isRegExpOrigin
      ) {
        allowedOriginValue = requestOrigin;
      } else {
        allowedOriginValue = false;
      }
    } else {
      allowedOriginValue = isOriginAllowedSync(
        requestOrigin,
        allowedOrigin as Exclude<typeof allowedOrigin, (...args: never[]) => unknown>,
        blockNullOrigin,
        allowedOriginSet,
        isRegExpOrigin
      );
      if (allowedOriginValue && requestOrigin !== 'null') {
        addCachedVerified(requestOrigin);
      }
    }

    if (allowedOriginValue && applyOriginHeadersAndCheckShortCircuit(ctx, allowedOriginValue)) {
      return RESOLVED_PROMISE;
    }

    return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
  };

  Object.defineProperty(middleware, SECURITY_AUDIT, {
    value: auditVerdict,
    enumerable: false,
  });

  return middleware;
}

/**
 * Type-safe CORS options builder for complex configurations.
 *
 * @example
 * ```typescript
 * const options = createCorsOptions()
 *   .allowOrigin('https://example.com')
 *   .allowCredentials()
 *   .exposeHeaders(['X-Request-Id'])
 *   .build();
 *
 * app.use(cors(options));
 * ```
 */
export class CorsOptionsBuilder {
  private options: CorsOptions = {};

  allowOrigin(origin: CorsOptions['origin']): this {
    this.options.origin = origin;
    return this;
  }

  allowMethods(methods: string | string[]): this {
    this.options.methods = methods;
    return this;
  }

  allowHeaders(headers: string | string[]): this {
    this.options.allowedHeaders = headers;
    return this;
  }

  exposeHeaders(headers: string | string[]): this {
    this.options.exposedHeaders = headers;
    return this;
  }

  allowCredentials(allow = true): this {
    this.options.credentials = allow;
    return this;
  }

  setMaxAge(seconds: number): this {
    this.options.maxAge = seconds;
    return this;
  }

  allowPrivateNetwork(allow = true): this {
    this.options.privateNetworkAccess = allow;
    return this;
  }

  blockNull(block = true): this {
    this.options.blockNullOrigin = block;
    return this;
  }

  build(): CorsOptions {
    return { ...this.options };
  }
}

export function createCorsOptions(): CorsOptionsBuilder {
  return new CorsOptionsBuilder();
}
