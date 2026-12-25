/**
 * @nextrush/cookies - Cookie Serialization
 *
 * RFC 6265 compliant cookie serialization with security hardening.
 *
 * @packageDocumentation
 */

import { COOKIE_PREFIXES, MAX_COOKIE_SIZE } from './constants.js';
import type { CookieOptions, SameSiteValue } from './types.js';
import {
  isValidCookieName,
  sanitizeCookieValue,
  SecurityError,
  validateCookieOptions,
  validateCookiePrefix,
} from './validation.js';

// Exact unescaped ASCII set for ECMAScript encodeURIComponent: A-Z a-z 0-9 - _ . ! ~ * ' ( )
const URI_UNESCAPED = new Uint8Array(128);
for (let c = 48; c <= 57; c++) URI_UNESCAPED[c] = 1;
for (let c = 65; c <= 90; c++) URI_UNESCAPED[c] = 1;
for (let c = 97; c <= 122; c++) URI_UNESCAPED[c] = 1;
for (const ch of "-_.!~*'()") URI_UNESCAPED[ch.charCodeAt(0)] = 1;

function needsUriEncode(val: string): boolean {
  for (let i = 0; i < val.length; i++) {
    const code = val.charCodeAt(i);
    if (code >= 128 || URI_UNESCAPED[code] === 0) return true;
  }
  return false;
}

/**
 * Serialize a cookie to Set-Cookie header format.
 *
 * Implements RFC 6265 with security hardening:
 * - CRLF injection prevention
 * - Cookie prefix validation (__Secure-, __Host-)
 * - Size limit enforcement
 * - Secure defaults
 *
 * @param name - Cookie name
 * @param value - Cookie value
 * @param options - Cookie options
 * @returns Set-Cookie header value
 *
 * @throws {SecurityError} If cookie name/value contains dangerous characters
 * @throws {SecurityError} If cookie prefix requirements not met
 * @throws {RangeError} If cookie exceeds size limit
 *
 * @example
 * ```typescript
 * // Basic cookie (defaults: Path=/, HttpOnly, Secure via 'auto', SameSite=Lax)
 * serializeCookie('session', 'abc123', { httpOnly: true });
 * // 'session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax'
 *
 * // Secure cookie with prefix
 * serializeCookie('__Secure-token', 'xyz', { secure: true });
 * // '__Secure-token=xyz; Path=/; HttpOnly; Secure; SameSite=Lax'
 * ```
 */
export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const httpOnly = options.httpOnly ?? true;
  const sameSite = options.sameSite ?? 'lax';
  const path = options.path ?? '/';
  const secure = options.secure ?? 'auto';

  if (!isValidCookieName(name)) {
    throw new SecurityError(
      `Invalid cookie name: "${name}". Cookie names must be RFC 6265 tokens.`,
      'INVALID_COOKIE_NAME'
    );
  }

  // Validate prefix/options against resolved attributes without spreading a new object.
  const resolvedCheck: CookieOptions =
    options.secure === secure && options.path === path && options.sameSite === sameSite
      ? options
      : { domain: options.domain, path, sameSite, secure };

  validateCookiePrefix(name, resolvedCheck);
  validateCookieOptions(resolvedCheck);

  const sanitizedValue = sanitizeCookieValue(value);
  const encodedValue = needsUriEncode(sanitizedValue)
    ? encodeURIComponent(sanitizedValue)
    : sanitizedValue;

  let cookie = `${name}=${encodedValue}`;

  if (options.domain) {
    cookie += `; Domain=${options.domain}`;
  }

  if (path) {
    cookie += `; Path=${path}`;
  }

  if (options.expires) {
    const expiresDate =
      options.expires instanceof Date ? options.expires : new Date(options.expires);
    cookie += `; Expires=${expiresDate.toUTCString()}`;
  }

  if (options.maxAge !== undefined) {
    if (!Number.isFinite(options.maxAge) || options.maxAge < 0) {
      // ax-allow: web-spec
      throw new RangeError('maxAge must be a non-negative number');
    }
    const maxAge = Math.floor(options.maxAge);
    cookie += `; Max-Age=${String(maxAge)}`;
  }

  if (httpOnly) {
    cookie += '; HttpOnly';
  }

  if (secure) {
    cookie += '; Secure';
  }

  cookie += `; SameSite=${normalizeSameSite(sameSite)}`;

  if (options.priority) {
    if (typeof options.priority !== 'string') {
      throw new SecurityError(
        `Invalid cookie priority: expected a string, got ${typeof options.priority}.`,
        'INVALID_PRIORITY'
      );
    }
    let priorityUnsafe = false;
    for (let i = 0; i < options.priority.length; i++) {
      const c = options.priority.charCodeAt(i);
      if (c <= 0x1f || c === 0x7f || c === 0x3b) {
        priorityUnsafe = true;
        break;
      }
    }
    if (priorityUnsafe) {
      throw new SecurityError(
        `Invalid cookie priority: "${options.priority}". Priority must not contain control characters or semicolons.`,
        'INVALID_PRIORITY'
      );
    }
    const priority =
      options.priority.charAt(0).toUpperCase() + options.priority.slice(1).toLowerCase();
    cookie += `; Priority=${priority}`;
  }

  if (options.partitioned) {
    cookie += '; Partitioned';
  }

  if (cookie.length > MAX_COOKIE_SIZE) {
    // ax-allow: web-spec
    throw new RangeError(
      `Cookie "${name}" exceeds maximum size of ${String(MAX_COOKIE_SIZE)} bytes (got ${String(cookie.length)})`
    );
  }

  return cookie;
}

/**
 * Normalize SameSite value to proper casing.
 */
function normalizeSameSite(sameSite: SameSiteValue): string {
  if (sameSite === true) {
    return 'Strict';
  }
  if (sameSite === false) {
    return 'None';
  }
  if (typeof sameSite !== 'string') {
    return 'Lax';
  }
  const lower = sameSite.toLowerCase();
  switch (lower) {
    case 'strict':
      return 'Strict';
    case 'lax':
      return 'Lax';
    case 'none':
      return 'None';
    default:
      return 'Lax';
  }
}

/**
 * Create a Set-Cookie header to delete a cookie.
 *
 * @param name - Cookie name to delete
 * @param options - Path and domain must match the original cookie
 * @returns Set-Cookie header value that deletes the cookie
 *
 * @example
 * ```typescript
 * const header = createDeleteCookie('session', { path: '/' });
 * // 'session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0'
 * ```
 */
const EPOCH_UTC_STRING = 'Thu, 01 Jan 1970 00:00:00 GMT';

export function createDeleteCookie(
  name: string,
  options: Pick<CookieOptions, 'domain' | 'path'> = {}
): string {
  // Prefixed cookies (__Secure-/__Host-) require Secure — and __Host- also
  // requires Path=/ and no Domain. A deletion cookie must satisfy the same
  // prefix rules or serializeCookie would reject it (CK-2).
  if (!isValidCookieName(name)) {
    throw new SecurityError(
      `Invalid cookie name: "${name}". Cookie names must be RFC 6265 tokens.`,
      'INVALID_COOKIE_NAME'
    );
  }

  const isHostPrefix = name.startsWith(COOKIE_PREFIXES.HOST);
  const requiresSecure = isHostPrefix || name.startsWith(COOKIE_PREFIXES.SECURE);
  const path = isHostPrefix ? '/' : (options.path ?? '/');
  const domain = isHostPrefix ? undefined : options.domain;

  const checkOpts: CookieOptions = { domain, path, secure: requiresSecure };
  validateCookiePrefix(name, checkOpts);
  validateCookieOptions(checkOpts);

  let cookie = `${name}=`;
  if (domain) cookie += `; Domain=${domain}`;
  if (path) cookie += `; Path=${path}`;
  cookie += `; Expires=${EPOCH_UTC_STRING}; Max-Age=0`;
  if (requiresSecure) cookie += '; Secure';

  if (cookie.length > MAX_COOKIE_SIZE) {
    // ax-allow: web-spec
    throw new RangeError(
      `Cookie "${name}" exceeds maximum size of ${String(MAX_COOKIE_SIZE)} bytes (got ${String(cookie.length)})`
    );
  }

  return cookie;
}

/**
 * Create a __Secure- prefixed cookie.
 *
 * @param name - Cookie name (without prefix)
 * @param value - Cookie value
 * @param options - Cookie options (secure will be forced true)
 * @returns Set-Cookie header value
 *
 * @example
 * ```typescript
 * createSecurePrefixCookie('token', 'abc123', { httpOnly: true });
 * // '__Secure-token=abc123; Path=/; HttpOnly; Secure; SameSite=Lax'
 * ```
 */
export function createSecurePrefixCookie(
  name: string,
  value: string,
  options: CookieOptions = {}
): string {
  const prefixedName = name.startsWith(COOKIE_PREFIXES.SECURE)
    ? name
    : `${COOKIE_PREFIXES.SECURE}${name}`;

  return serializeCookie(prefixedName, value, {
    ...options,
    secure: true,
  });
}

/**
 * Create a __Host- prefixed cookie.
 *
 * Requirements: Secure=true, Path=/, no Domain attribute.
 *
 * @param name - Cookie name (without prefix)
 * @param value - Cookie value
 * @param options - Cookie options
 * @returns Set-Cookie header value
 *
 * @example
 * ```typescript
 * createHostPrefixCookie('session', 'abc123', { httpOnly: true });
 * // '__Host-session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax'
 * ```
 */
export function createHostPrefixCookie(
  name: string,
  value: string,
  options: Omit<CookieOptions, 'domain' | 'path' | 'secure'> = {}
): string {
  const prefixedName = name.startsWith(COOKIE_PREFIXES.HOST)
    ? name
    : `${COOKIE_PREFIXES.HOST}${name}`;

  return serializeCookie(prefixedName, value, {
    ...options,
    secure: true,
    path: '/',
    domain: undefined,
  });
}
