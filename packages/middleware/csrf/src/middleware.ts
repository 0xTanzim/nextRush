import { isCookieOws as isTrimSpace } from '@nextrush/http-codec/http';
import {
  SECURITY_AUDIT,
  StageEffects,
  classifyStageEffects,
  stampMiddlewareMeta,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Context, Middleware, SecurityAuditVerdict } from '@nextrush/types';
import { ForbiddenError, NextRushError, toErrorEnvelope } from '@nextrush/errors';
import {
  CSRF_FIELD,
  CSRF_HEADER,
  DEFAULT_COOKIE_NAME,
  DEFAULT_IGNORED_METHODS,
  DEFAULT_TOKEN_SIZE,
  ERRORS,
  XSRF_HEADER,
} from './constants.js';
import {
  constantTimeTokenEqual,
  generateToken,
  isValidTokenShape,
  validateToken,
} from './token.js';
import type {
  CsrfContext,
  CsrfCookieOptions,
  CsrfMiddleware,
  CsrfOptions,
  TokenExtractor,
} from './types.js';


const MAX_CSRF_COOKIES = 256;

function parseCookie(cookieHeader: string, name: string): string | undefined {
  const len = cookieHeader.length;
  const nameLen = name.length;
  let pos = 0;
  let count = 0;

  while (pos < len && count < MAX_CSRF_COOKIES) {
    count++;
    let semi = cookieHeader.indexOf(';', pos);
    if (semi === -1) semi = len;

    let start = pos;
    while (start < semi && isTrimSpace(cookieHeader.charCodeAt(start))) start++;

    const eq = start + nameLen;
    if (eq < semi && cookieHeader.charCodeAt(eq) === 0x3d && cookieHeader.startsWith(name, start)) {
      let vStart = eq + 1;
      let vEnd = semi;
      while (vStart < vEnd && isTrimSpace(cookieHeader.charCodeAt(vStart))) vStart++;
      while (vEnd > vStart && isTrimSpace(cookieHeader.charCodeAt(vEnd - 1))) vEnd--;
      if (
        vEnd - vStart >= 2 &&
        cookieHeader.charCodeAt(vStart) === 0x22 &&
        cookieHeader.charCodeAt(vEnd - 1) === 0x22
      ) {
        vStart++;
        vEnd--;
      }
      return cookieHeader.slice(vStart, vEnd);
    }

    pos = semi + 1;
  }

  return undefined;
}


/**
 * Default token extraction strategy.
 *
 * Checks in order:
 *   1. `x-csrf-token` header (standard)
 *   2. `x-xsrf-token` header (Angular convention)
 *   3. `_csrf` body field (form submission)
 *
 * The query string is never read — a token there would leak into access
 * logs, `Referer` headers, and browser history. Applications that need
 * query-string extraction supply an explicit `getTokenFromRequest`.
 */
function defaultTokenExtractor(ctx: Context): string | undefined | Promise<string | undefined> {
  const headerToken = ctx.get(CSRF_HEADER) ?? ctx.get(XSRF_HEADER);
  if (headerToken) return headerToken;

  return ctx.readBody<Record<string, unknown> | undefined>().then((body) => {
    if (body && typeof body === 'object' && CSRF_FIELD in body) {
      const val = body[CSRF_FIELD];
      if (typeof val === 'string') return val;
    }
    return undefined;
  });
}


/**
 * Validate the request's `Origin` against the configured allowlist.
 *
 * Never compares against `Host` — that header is attacker-controlled on any
 * request the client fully constructs. `Sec-Fetch-Site` is honored only as a
 * reject signal (`cross-site` fails before the allowlist is even consulted);
 * it never grants access on its own. A missing `Origin` fails closed.
 */
function checkOrigin(ctx: Context, allowedOriginsSet: Set<string>): boolean {
  const fetchSite = ctx.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite === 'cross-site') return false;

  const origin = ctx.get('origin');
  if (!origin) return false;

  return allowedOriginsSet.has(origin);
}

function firstExcludeSegment(path: string): string {
  if (path.length === 0 || path.charCodeAt(0) !== 0x2f) return '';
  const slash = path.indexOf('/', 1);
  return slash === -1 ? path.slice(1) : path.slice(1, slash);
}

interface CompiledExcludeMatcher {
  exact: Set<string>;
  rootSingleWildcard: boolean;
  rootDoubleWildcard: boolean;
  singleWildcardByFirstSeg: Map<string, string[]>;
  doubleWildcardByFirstSeg: Map<string, string[]>;
}

function compileExcludePaths(excludePaths: string[]): CompiledExcludeMatcher | undefined {
  if (excludePaths.length === 0) return undefined;
  const exact = new Set<string>();
  let rootSingleWildcard = false;
  let rootDoubleWildcard = false;
  const singleWildcardByFirstSeg = new Map<string, string[]>();
  const doubleWildcardByFirstSeg = new Map<string, string[]>();

  for (const pattern of excludePaths) {
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -2);
      if (prefix === '' || prefix === '/') {
        rootSingleWildcard = true;
      } else {
        const seg = firstExcludeSegment(prefix);
        let list = singleWildcardByFirstSeg.get(seg);
        if (list === undefined) {
          list = [];
          singleWildcardByFirstSeg.set(seg, list);
        }
        list.push(prefix);
      }
    } else if (pattern.endsWith('/**')) {
      const prefix = pattern.slice(0, -3);
      if (prefix === '' || prefix === '/') {
        rootDoubleWildcard = true;
      } else {
        const seg = firstExcludeSegment(prefix);
        let list = doubleWildcardByFirstSeg.get(seg);
        if (list === undefined) {
          list = [];
          doubleWildcardByFirstSeg.set(seg, list);
        }
        list.push(prefix);
      }
    } else {
      exact.add(pattern);
    }
  }

  return {
    exact,
    rootSingleWildcard,
    rootDoubleWildcard,
    singleWildcardByFirstSeg,
    doubleWildcardByFirstSeg,
  };
}

const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function hasUnsafeCookieAttr(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x3b) return true;
  }
  return false;
}

function hasUnsafePathSegments(path: string): boolean {
  if (path.includes('\\') || path.includes('\0')) return true;
  for (const seg of path.split('/')) {
    if (seg === '..' || seg === '.') return true;
    if (seg.includes('%')) {
      const lower = seg.toLowerCase();
      if (
        lower.includes('%2e') ||
        lower.includes('%2f') ||
        lower.includes('%5c') ||
        lower.includes('%00') ||
        lower.includes('%c0') ||
        lower.includes('%c1') ||
        lower.includes('%e0%80') ||
        lower.includes('%f0%80')
      ) {
        return true;
      }
    }
  }
  return false;
}

function isPathExcluded(path: string, matcher: CompiledExcludeMatcher): boolean {
  if (hasUnsafePathSegments(path)) return false;
  if (matcher.exact.has(path)) return true;
  if (matcher.rootDoubleWildcard) return true;
  if (matcher.rootSingleWildcard && path.startsWith('/') && !path.includes('/', 1)) return true;

  const firstSeg = firstExcludeSegment(path);
  const singleList = matcher.singleWildcardByFirstSeg.get(firstSeg);
  if (singleList !== undefined) {
    for (const prefix of singleList) {
      if (path.startsWith(prefix) && path.length > prefix.length && path.charCodeAt(prefix.length) === 0x2f) {
        if (!path.includes('/', prefix.length + 1)) return true;
      }
    }
  }

  const doubleList = matcher.doubleWildcardByFirstSeg.get(firstSeg);
  if (doubleList !== undefined) {
    for (const prefix of doubleList) {
      if (path === prefix || (path.startsWith(prefix) && path.charCodeAt(prefix.length) === 0x2f)) {
        return true;
      }
    }
  }

  return false;
}


function serializeCsrfCookie(name: string, value: string, options: ResolvedCookieOptions): string {
  let cookie = `${name}=${value}`;

  if (options.path) cookie += `; Path=${options.path}`;
  if (options.domain) cookie += `; Domain=${options.domain}`;
  if (options.maxAge !== undefined && Number.isFinite(options.maxAge) && options.maxAge >= 0) {
    cookie += `; Max-Age=${String(Math.floor(options.maxAge))}`;
  }
  if (options.secure) cookie += '; Secure';
  if (options.httpOnly) cookie += '; HttpOnly';
  // sameSite is typed as 'strict' | 'lax' | 'none' after Required<>, but callers
  // may pass empty string via type assertion — guard at runtime for safety.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (options.sameSite) {
    const lower = options.sameSite.toLowerCase();
    cookie += `; SameSite=${lower.charAt(0).toUpperCase() + lower.slice(1)}`;
  }

  return cookie;
}


/**
 * Resolved cookie options. `maxAge` stays optional (unlike `Required<CsrfCookieOptions>`)
 * so an omitted value can be distinguished from an explicit `0` — the cookie
 * only emits `Max-Age` when the application configured one.
 */
type ResolvedCookieOptions = Required<Omit<CsrfCookieOptions, 'maxAge'>> &
  Pick<CsrfCookieOptions, 'maxAge'>;

interface ResolvedOptions {
  getSecret: () => string;
  getSessionIdentifier: ((ctx: Context) => string | undefined) | undefined;
  getTokenFromRequest: TokenExtractor;
  ignoredMethods: Set<string>;
  excludeMatcher: CompiledExcludeMatcher | undefined;
  cookie: ResolvedCookieOptions;
  tokenSize: number;
  onError: (ctx: Context, reason: string) => void | Promise<void>;
  originCheck: boolean;
  allowedOriginsSet: Set<string>;
}



class CsrfConfigError extends NextRushError {
  constructor(code: string, message: string, status = 500) {
    super(message, { status, code, expose: true });
    this.name = 'CsrfConfigError';
  }
}

function resolveOptions(options: CsrfOptions): ResolvedOptions {
  const secret = options.secret;
  if (!secret) {
    throw new CsrfConfigError('CSRF_MISSING_SECRET', ERRORS.MISSING_SECRET);
  }

  const secretStr = typeof secret === 'function' ? secret() : secret;
  if (secretStr.length < 32) {
    throw new CsrfConfigError('CSRF_SECRET_TOO_SHORT', ERRORS.SECRET_TOO_SHORT);
  }

  const getSecret = typeof secret === 'function' ? secret : () => secret;

  const hasIdentifier = typeof options.getSessionIdentifier === 'function';
  const binding: unknown = options.sessionBinding;
  if (binding !== undefined && binding !== 'none') {
    throw new CsrfConfigError('CSRF_INVALID_SESSION_BINDING', ERRORS.INVALID_SESSION_BINDING);
  }
  if (!hasIdentifier && binding === undefined) {
    throw new CsrfConfigError('CSRF_MISSING_SESSION_DECISION', ERRORS.MISSING_SESSION_DECISION);
  }

  const originCheck = options.originCheck ?? true;
  const allowedOrigins = options.allowedOrigins ?? [];
  if (originCheck && allowedOrigins.length === 0) {
    throw new CsrfConfigError('CSRF_MISSING_ALLOWED_ORIGINS', ERRORS.MISSING_ALLOWED_ORIGINS);
  }

  const maxAge = options.cookie?.maxAge;
  if (maxAge !== undefined && (!Number.isFinite(maxAge) || maxAge < 0)) {
    throw new CsrfConfigError('CSRF_INVALID_MAX_AGE', `${ERRORS.INVALID_MAX_AGE}${String(maxAge)}`);
  }

  const cookieName = options.cookie?.name ?? DEFAULT_COOKIE_NAME;
  const cookiePath = options.cookie?.path ?? '/';
  const cookieDomain = options.cookie?.domain ?? '';

  if (!COOKIE_NAME_RE.test(cookieName)) {
    throw new CsrfConfigError(
      'CSRF_INVALID_COOKIE_OPTIONS',
      `Invalid CSRF cookie name: "${cookieName}" contains illegal characters`
    );
  }
  if (hasUnsafeCookieAttr(cookiePath)) {
    throw new CsrfConfigError(
      'CSRF_INVALID_COOKIE_OPTIONS',
      'Invalid CSRF cookie path: must not contain control characters or semicolons'
    );
  }
  if (cookieDomain && hasUnsafeCookieAttr(cookieDomain)) {
    throw new CsrfConfigError(
      'CSRF_INVALID_COOKIE_OPTIONS',
      'Invalid CSRF cookie domain: must not contain control characters or semicolons'
    );
  }

  const cookieOptions: ResolvedCookieOptions = {
    name: cookieName,
    path: cookiePath,
    sameSite: options.cookie?.sameSite ?? 'strict',
    secure: options.cookie?.secure ?? true,
    httpOnly: options.cookie?.httpOnly ?? false,
    domain: cookieDomain,
    maxAge,
  };

  if (cookieName.startsWith('__Host-')) {
    if (!cookieOptions.secure) {
      throw new CsrfConfigError(
        'CSRF_INVALID_COOKIE_PREFIX',
        'Cookies with __Host- prefix require secure: true'
      );
    }
    if (cookieOptions.domain) {
      throw new CsrfConfigError(
        'CSRF_INVALID_COOKIE_PREFIX',
        'Cookies with __Host- prefix cannot have a Domain attribute'
      );
    }
    if (cookieOptions.path !== '/') {
      throw new CsrfConfigError(
        'CSRF_INVALID_COOKIE_PREFIX',
        'Cookies with __Host- prefix must have path: "/"'
      );
    }
  } else if (cookieName.startsWith('__Secure-')) {
    if (!cookieOptions.secure) {
      throw new CsrfConfigError(
        'CSRF_INVALID_COOKIE_PREFIX',
        'Cookies with __Secure- prefix require secure: true'
      );
    }
  }

  const ignoredMethods = new Set(
    (options.ignoredMethods ?? [...DEFAULT_IGNORED_METHODS]).map((m) => m.toUpperCase())
  );

  const defaultOnError = (ctx: Context, reason: string): void => {
    ctx.status = 403;
    ctx.json(
      toErrorEnvelope(new ForbiddenError(reason, { code: 'CSRF_VALIDATION_FAILED' })),
    );
  };

  return {
    getSecret,
    getSessionIdentifier: options.getSessionIdentifier,
    getTokenFromRequest: options.getTokenFromRequest ?? defaultTokenExtractor,
    ignoredMethods,
    excludeMatcher: compileExcludePaths(options.excludePaths ?? []),
    cookie: cookieOptions,
    tokenSize: options.tokenSize ?? DEFAULT_TOKEN_SIZE,
    onError: options.onError ?? defaultOnError,
    originCheck,
    allowedOriginsSet: new Set(allowedOrigins),
  };
}


/**
 * Create CSRF protection middleware using the Signed Double-Submit Cookie pattern.
 *
 * @param options - CSRF configuration
 * @returns Object containing `protect` middleware and `tokenProvider` middleware
 *
 * @example
 * ```typescript
 * import { csrf } from '@nextrush/csrf';
 *
 * const { protect, tokenProvider } = csrf({
 *   secret: process.env.CSRF_SECRET!,
 *   getSessionIdentifier: (ctx) => ctx.state.sessionId,
 * });
 *
 * // Apply to all routes
 * app.use(protect);
 *
 * // Or use tokenProvider on GET routes to issue tokens
 * router.get('/csrf-token', tokenProvider, (ctx) => {
 *   ctx.json({ token: ctx.state.csrf.cookieToken });
 * });
 * ```
 */
const UNREAD_COOKIE = Symbol('unread');

class LazyCsrfContext implements CsrfContext {
  private readonly _ctx: Context;
  private readonly _resolved: ResolvedOptions;
  private _cookieToken: string | undefined | typeof UNREAD_COOKIE;
  private _generatedTokenPromise: Promise<string> | undefined;

  constructor(
    ctx: Context,
    resolved: ResolvedOptions,
    preExtractedToken: string | undefined | typeof UNREAD_COOKIE = UNREAD_COOKIE
  ) {
    this._ctx = ctx;
    this._resolved = resolved;
    this._cookieToken = preExtractedToken;
  }

  get cookieToken(): string | undefined {
    if (this._cookieToken === UNREAD_COOKIE) {
      const hdr = this._ctx.get('cookie');
      this._cookieToken = hdr ? parseCookie(hdr, this._resolved.cookie.name) : undefined;
    }
    return this._cookieToken;
  }

  generateToken(): Promise<string> {
    if (this._generatedTokenPromise !== undefined) {
      return this._generatedTokenPromise;
    }

    const resolved = this._resolved;
    const currentSecret = resolved.getSecret();
    const sessionId = resolved.getSessionIdentifier?.(this._ctx);
    const pending = generateToken(currentSecret, sessionId, resolved.tokenSize).then((token) => {
      const cookieValue = serializeCsrfCookie(resolved.cookie.name, token, resolved.cookie);
      this._ctx.set('Set-Cookie', cookieValue);
      this._cookieToken = token;
      return token;
    });
    this._generatedTokenPromise = pending;
    return pending;
  }
}

function normalizeMethodFast(raw: string): string {
  if (
    raw === 'GET' ||
    raw === 'POST' ||
    raw === 'HEAD' ||
    raw === 'OPTIONS' ||
    raw === 'TRACE' ||
    raw === 'QUERY'
  ) {
    return raw;
  }
  return raw.toUpperCase();
}

function extractCookieToken(ctx: Context, cookieName: string): string | undefined {
  const cookieHeader = ctx.get('cookie');
  return cookieHeader ? parseCookie(cookieHeader, cookieName) : undefined;
}

export function csrf(options: CsrfOptions): CsrfMiddleware {
  const resolved = resolveOptions(options);

  async function verifyUnsafeRequest(
    ctx: Context,
    next: () => Promise<void>
  ): Promise<void> {
    if (resolved.originCheck && !checkOrigin(ctx, resolved.allowedOriginsSet)) {
      return resolved.onError(ctx, ERRORS.ORIGIN_MISMATCH);
    }

    const cookieToken = extractCookieToken(ctx, resolved.cookie.name);
    (ctx.state as Record<string, unknown>).csrf = new LazyCsrfContext(ctx, resolved, cookieToken);

    if (!cookieToken) {
      return resolved.onError(ctx, ERRORS.MISSING_COOKIE);
    }

    const rawSubmitted = resolved.getTokenFromRequest(ctx);
    const submittedToken =
      rawSubmitted !== null && typeof rawSubmitted === 'object' && 'then' in rawSubmitted
        ? await rawSubmitted
        : rawSubmitted;
    if (!submittedToken) {
      return resolved.onError(ctx, ERRORS.MISSING_TOKEN);
    }

    if (!isValidTokenShape(cookieToken) || !isValidTokenShape(submittedToken)) {
      return resolved.onError(ctx, ERRORS.INVALID_TOKEN);
    }

    if (!constantTimeTokenEqual(cookieToken, submittedToken)) {
      return resolved.onError(ctx, ERRORS.TOKEN_MISMATCH);
    }

    const currentSecret = resolved.getSecret();
    const sessionId = resolved.getSessionIdentifier?.(ctx);
    const isValid = await validateToken(cookieToken, currentSecret, sessionId);
    if (!isValid) {
      return resolved.onError(ctx, ERRORS.INVALID_TOKEN);
    }

    return next();
  }

  const protect: Middleware = (ctx, next) => {
    const method = normalizeMethodFast(ctx.method);
    if (
      resolved.ignoredMethods.has(method) ||
      (resolved.excludeMatcher !== undefined && isPathExcluded(ctx.path, resolved.excludeMatcher))
    ) {
      (ctx.state as Record<string, unknown>).csrf = new LazyCsrfContext(ctx, resolved);
      return next();
    }

    return verifyUnsafeRequest(ctx, next);
  };

  const tokenProvider: Middleware = (ctx, next) => {
    (ctx.state as Record<string, unknown>).csrf = new LazyCsrfContext(ctx, resolved);
    return next();
  };

  function auditVerdict(): SecurityAuditVerdict {
    if (!resolved.cookie.secure) {
      return {
        level: 'warn',
        message:
          "csrf({ cookie: { secure: false } }) serves the CSRF cookie without the 'Secure' " +
          'attribute — it can be intercepted or overwritten over plaintext HTTP. Remove the ' +
          'override to keep the secure default, or confirm this is intentional for local development.',
      };
    }
    return { level: 'ok' };
  }

  Object.defineProperty(protect, 'tokenProvider', {
    value: tokenProvider,
    enumerable: true,
  });

  Object.defineProperty(protect, SECURITY_AUDIT, {
    value: auditVerdict,
    enumerable: false,
  });
  stampMiddlewareMeta(protect, { name: 'csrf', category: 'security' });

  const readsBody =
    options.getTokenFromRequest === undefined ||
    (classifyStageEffects(options.getTokenFromRequest as unknown as Middleware) &
      StageEffects.READS_BODY) !==
      0;
  tagStageEffects(
    protect,
    StageEffects.HARDENS_HTTP | (readsBody ? StageEffects.READS_BODY : 0)
  );
  tagSecurityCapabilities(protect, ['csrf']);
  tagStageEffects(tokenProvider, StageEffects.HARDENS_HTTP);

  return protect as CsrfMiddleware;
}
