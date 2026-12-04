/**
 * @nextrush/csrf - Middleware
 *
 * Signed Double-Submit Cookie CSRF protection middleware.
 *
 * Pattern (OWASP recommended):
 *   1. Server generates HMAC-signed token → sets cookie (NOT httpOnly)
 *   2. Client reads cookie → sends token back via header/body
 *   3. Server validates: token HMAC is authentic AND cookie matches submitted token
 *
 * Why this is secure:
 *   - Attacker cannot read cross-origin cookies (SameSite + Secure)
 *   - Attacker cannot forge tokens without the HMAC secret
 *   - Session binding prevents cookie injection from subdomains
 *   - Constant-time comparison prevents timing attacks
 *
 * @packageDocumentation
 */

import type { Context, Middleware } from '@nextrush/types';
import { SECURITY_AUDIT, type SecurityAuditVerdict } from '@nextrush/types';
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


function isTrimSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code <= 0x1f;
}

/**
 * Zero-split single-cookie scanner avoiding array allocation and V8 map transitions.
 */
function parseCookie(cookieHeader: string, name: string): string | undefined {
  const len = cookieHeader.length;
  const nameLen = name.length;
  let pos = 0;

  while (pos < len) {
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

  // The body may be unread under lazy parsing (RFC-047); reading it here is the
  // documented explicit consumption, not an implicit one.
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
  const fetchSite = ctx.get('sec-fetch-site');
  if (fetchSite === 'cross-site') return false;

  const origin = ctx.get('origin');
  if (!origin) return false;

  return allowedOriginsSet.has(origin);
}

interface CompiledExcludeMatcher {
  exact: Set<string>;
  singleWildcardPrefixes: string[];
  doubleWildcardPrefixes: string[];
}

function compileExcludePaths(excludePaths: string[]): CompiledExcludeMatcher | undefined {
  if (excludePaths.length === 0) return undefined;
  const exact = new Set<string>();
  const singleWildcardPrefixes: string[] = [];
  const doubleWildcardPrefixes: string[] = [];

  for (const pattern of excludePaths) {
    if (pattern.endsWith('/*')) {
      singleWildcardPrefixes.push(pattern.slice(0, -2));
    } else if (pattern.endsWith('/**')) {
      doubleWildcardPrefixes.push(pattern.slice(0, -3));
    } else {
      exact.add(pattern);
    }
  }

  return { exact, singleWildcardPrefixes, doubleWildcardPrefixes };
}

function isPathExcluded(path: string, matcher: CompiledExcludeMatcher): boolean {
  if (matcher.exact.has(path)) return true;

  for (let i = 0; i < matcher.singleWildcardPrefixes.length; i++) {
    const prefix = matcher.singleWildcardPrefixes[i]!;
    if (path.startsWith(prefix) && path.length > prefix.length && path.charCodeAt(prefix.length) === 0x2f) {
      if (path.indexOf('/', prefix.length + 1) === -1) return true;
    }
  }

  for (let i = 0; i < matcher.doubleWildcardPrefixes.length; i++) {
    const prefix = matcher.doubleWildcardPrefixes[i]!;
    if (path === prefix || (path.startsWith(prefix) && path.charCodeAt(prefix.length) === 0x2f)) {
      return true;
    }
  }

  return false;
}


function serializeCookie(name: string, value: string, options: ResolvedCookieOptions): string {
  let cookie = `${name}=${value}`;

  if (options.path) cookie += `; Path=${options.path}`;
  if (options.domain) cookie += `; Domain=${options.domain}`;
  if (options.maxAge !== undefined) cookie += `; Max-Age=${String(options.maxAge)}`;
  if (options.secure) cookie += '; Secure';
  if (options.httpOnly) cookie += '; HttpOnly';
  // sameSite is typed as 'strict' | 'lax' | 'none' after Required<>, but callers
  // may pass empty string via type assertion — guard at runtime for safety.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (options.sameSite) {
    cookie += `; SameSite=${options.sameSite.charAt(0).toUpperCase() + options.sameSite.slice(1)}`;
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

function validateMaxAge(maxAge: number): void {
  if (!Number.isFinite(maxAge) || maxAge < 0) {
    throw new Error(`${ERRORS.INVALID_MAX_AGE}${String(maxAge)}`);
  }
}

function validateSessionDecision(options: CsrfOptions): void {
  const hasIdentifier = typeof options.getSessionIdentifier === 'function';
  const binding: unknown = options.sessionBinding;

  if (binding !== undefined && binding !== 'none') {
    throw new Error(ERRORS.INVALID_SESSION_BINDING);
  }
  if (!hasIdentifier && binding === undefined) {
    throw new Error(ERRORS.MISSING_SESSION_DECISION);
  }
}

function resolveOptions(options: CsrfOptions): ResolvedOptions {
  const secret = options.secret;
  if (!secret) {
    throw new Error(ERRORS.MISSING_SECRET);
  }

  const secretStr = typeof secret === 'function' ? secret() : secret;
  if (secretStr.length < 32) {
    throw new Error(ERRORS.SECRET_TOO_SHORT);
  }

  const getSecret = typeof secret === 'function' ? secret : () => secret;

  validateSessionDecision(options);

  const originCheck = options.originCheck ?? true;
  const allowedOrigins = options.allowedOrigins ?? [];
  if (originCheck && allowedOrigins.length === 0) {
    throw new Error(ERRORS.MISSING_ALLOWED_ORIGINS);
  }

  if (options.cookie?.maxAge !== undefined) {
    validateMaxAge(options.cookie.maxAge);
  }

  const cookieName = options.cookie?.name ?? DEFAULT_COOKIE_NAME;
  const cookieOptions: ResolvedCookieOptions = {
    name: cookieName,
    path: options.cookie?.path ?? '/',
    sameSite: options.cookie?.sameSite ?? 'strict',
    secure: options.cookie?.secure ?? true,
    httpOnly: options.cookie?.httpOnly ?? false,
    domain: options.cookie?.domain ?? '',
    maxAge: options.cookie?.maxAge,
  };

  if (cookieName.startsWith('__Host-')) {
    if (!cookieOptions.secure) {
      throw new Error('Cookies with __Host- prefix require secure: true');
    }
    if (cookieOptions.domain) {
      throw new Error('Cookies with __Host- prefix cannot have a Domain attribute');
    }
    if (cookieOptions.path !== '/') {
      throw new Error('Cookies with __Host- prefix must have path: "/"');
    }
  }

  // Resolve ignored methods as Set for O(1) lookup
  const ignoredMethods = new Set(
    (options.ignoredMethods ?? [...DEFAULT_IGNORED_METHODS]).map((m) => m.toUpperCase())
  );

  const defaultOnError = (ctx: Context, reason: string): void => {
    ctx.status = 403;
    ctx.json({ error: 'CSRF validation failed', message: reason });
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
  private _generated = false;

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

  async generateToken(): Promise<string> {
    const resolved = this._resolved;
    const currentSecret = resolved.getSecret();
    const sessionId = resolved.getSessionIdentifier?.(this._ctx);
    const token = await generateToken(currentSecret, sessionId, resolved.tokenSize);

    if (!this._generated) {
      const cookieValue = serializeCookie(resolved.cookie.name, token, resolved.cookie);
      this._ctx.set('Set-Cookie', cookieValue);
      this._generated = true;
    }

    return token;
  }
}

function normalizeMethodFast(raw: string): string {
  if (raw === 'GET' || raw === 'POST' || raw === 'HEAD' || raw === 'OPTIONS' || raw === 'TRACE') {
    return raw;
  }
  return raw.toUpperCase();
}

export function csrf(options: CsrfOptions): CsrfMiddleware {
  const resolved = resolveOptions(options);

  function extractCookieToken(ctx: Context): string | undefined {
    const cookieHeader = ctx.get('cookie');
    if (!cookieHeader) return undefined;
    return parseCookie(cookieHeader, resolved.cookie.name);
  }

  async function verifyUnsafeRequest(
    ctx: Context,
    next: () => Promise<void>
  ): Promise<void> {
    if (resolved.originCheck && !checkOrigin(ctx, resolved.allowedOriginsSet)) {
      return resolved.onError(ctx, ERRORS.ORIGIN_MISMATCH);
    }

    const cookieToken = extractCookieToken(ctx);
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

    // Structural shape check BEFORE any crypto.subtle call — a malformed
    // token is rejected at zero cryptographic cost.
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
    if (resolved.ignoredMethods.has(method)) {
      (ctx.state as Record<string, unknown>).csrf = new LazyCsrfContext(ctx, resolved);
      return next();
    }

    if (resolved.excludeMatcher !== undefined && isPathExcluded(ctx.path, resolved.excludeMatcher)) {
      (ctx.state as Record<string, unknown>).csrf = new LazyCsrfContext(ctx, resolved);
      return next();
    }

    return verifyUnsafeRequest(ctx, next);
  };

  const tokenProvider: Middleware = (ctx, next) => {
    (ctx.state as Record<string, unknown>).csrf = new LazyCsrfContext(ctx, resolved);
    return next();
  };

  /**
   * Boot-time verdict for `cookie.secure: false` (task 8.1): the CSRF cookie
   * is the double-submit token itself — serving it without `Secure` lets it
   * be intercepted or overwritten on a shared/plaintext network. Warns
   * rather than throws (local plaintext development is a legitimate use).
   */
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

  Object.defineProperty(protect, SECURITY_AUDIT, {
    value: auditVerdict,
    enumerable: false,
  });

  return { protect, tokenProvider };
}
