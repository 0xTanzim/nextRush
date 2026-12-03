/**
 * @nextrush/cookies - Cookie Parsing
 *
 * RFC 6265 compliant cookie parsing with security hardening.
 *
 * @packageDocumentation
 */

import { MAX_COOKIES_PER_DOMAIN } from './constants.js';
import { sanitizeCookieValue } from './validation.js';

/**
 * Prototype for the per-request `ParsedCookies` container.
 *
 * `Object.create(null)` satisfies the same prototype-pollution requirement —
 * `Object.prototype` unreachable, so a cookie named `__proto__` binds as an
 * own key — but it additionally puts the object into V8 dictionary mode,
 * where property loads cannot be inline-cached. Deriving from a
 * null-prototype base instead keeps fast properties with identical safety.
 *
 * Carries its own copy rather than depending on `@nextrush/runtime`: no
 * `@nextrush/middleware/*` package currently depends on `runtime`, and one
 * leaf constant does not justify adding that edge.
 *
 * @see docs/adr/request-data/ADR-0021-fast-property-request-containers.md
 */
const NULL_PROTO: object = Object.create(null) as object;

// ============================================================================
// Types
// ============================================================================

/**
 * Parsed cookies as key-value pairs.
 */
export type ParsedCookies = Record<string, string>;

/**
 * Cookie parsing options.
 */
export interface ParseOptions {
  /**
   * Decode cookie values.
   * @default true
   */
  decode?: boolean;

  /**
   * Sanitize cookie values (remove control characters).
   * @default true
   */
  sanitize?: boolean;

  /**
   * Maximum number of cookies to parse.
   * Limits processing to defend against large Cookie headers.
   * @default 50
   */
  maxCookies?: number;
}

// ============================================================================
// Cookie Parsing
// ============================================================================

/**
 * Parse a Cookie header string into key-value pairs.
 *
 * @param cookieHeader - Cookie header string (e.g., "name=value; name2=value2")
 * @param options - Parsing options
 * @returns Parsed cookies object
 *
 * @example
 * ```typescript
 * const cookies = parseCookies('session=abc123; theme=dark');
 * // { session: 'abc123', theme: 'dark' }
 * ```
 */
export function parseCookies(
  cookieHeader: string | undefined | null,
  options: ParseOptions = {}
): ParsedCookies {
  const { decode = true, sanitize = true, maxCookies = MAX_COOKIES_PER_DOMAIN } = options;
  const cookies = Object.create(NULL_PROTO) as ParsedCookies;

  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }

  // Split by semicolon and optional whitespace
  const pairs = cookieHeader.split(/;\s*/);

  for (const pair of pairs) {
    if (!pair) continue;

    // Find first = sign (value can contain =)
    const equalIndex = pair.indexOf('=');
    if (equalIndex === -1) continue;

    const name = pair.slice(0, equalIndex).trim();
    let value = pair.slice(equalIndex + 1).trim();

    if (!name) continue;

    // Remove surrounding quotes if present
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }

    // Decode URL-encoded value
    if (decode) {
      try {
        value = decodeURIComponent(value);
      } catch {
        // decodeURIComponent failed on malformed percent-encoding.
        // Retain the raw value — common with browser quirks and legacy cookies.
      }
    }

    // Sanitize value (remove control characters)
    if (sanitize) {
      value = sanitizeCookieValue(value);
    }

    // First occurrence wins (per RFC 6265)
    if (!Object.hasOwn(cookies, name)) {
      cookies[name] = value;

      // Enforce cookie count limit to prevent DoS via large headers
      if (Object.keys(cookies).length >= maxCookies) {
        break;
      }
    }
  }

  return cookies;
}

/**
 * Get a single cookie value from a Cookie header.
 *
 * @param cookieHeader - Cookie header string
 * @param name - Cookie name to get
 * @param options - Parsing options
 * @returns Cookie value or undefined if not found
 *
 * @example
 * ```typescript
 * const session = getCookie('session=abc123; theme=dark', 'session');
 * // 'abc123'
 * ```
 */
export function getCookie(
  cookieHeader: string | undefined | null,
  name: string,
  options: ParseOptions = {}
): string | undefined {
  const cookies = parseCookies(cookieHeader, options);
  return cookies[name];
}

/**
 * Check if a cookie exists in the Cookie header.
 *
 * @param cookieHeader - Cookie header string
 * @param name - Cookie name to check
 * @returns True if cookie exists
 *
 * @example
 * ```typescript
 * hasCookie('session=abc123', 'session'); // true
 * hasCookie('session=abc123', 'token');   // false
 * ```
 */
export function hasCookie(cookieHeader: string | undefined | null, name: string): boolean {
  const cookies = parseCookies(cookieHeader, { decode: false, sanitize: false });
  return Object.hasOwn(cookies, name);
}

/**
 * Get all cookie names from a Cookie header.
 *
 * @param cookieHeader - Cookie header string
 * @returns Array of cookie names
 *
 * @example
 * ```typescript
 * getCookieNames('session=abc; theme=dark');
 * // ['session', 'theme']
 * ```
 */
export function getCookieNames(cookieHeader: string | undefined | null): string[] {
  const cookies = parseCookies(cookieHeader, { decode: false, sanitize: false });
  return Object.keys(cookies);
}
