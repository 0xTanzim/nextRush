import { MAX_COOKIES_PER_DOMAIN } from './constants.js';
import { sanitizeCookieValue } from './validation.js';

const NULL_PROTO: object = Object.create(null) as object;

export type ParsedCookies = Record<string, string>;

export interface ParseOptions {
  decode?: boolean;

  sanitize?: boolean;

  maxCookies?: number;
}

function isTrimSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code <= 0x1f || code === 0xa0;
}

function decodeAndSanitize(raw: string, decode: boolean, sanitize: boolean): string {
  let value = raw;
  if (decode && value.indexOf('%') !== -1) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // Retain raw value on malformed percent-encoding (legacy browser quirks).
    }
  }
  return sanitize ? sanitizeCookieValue(value) : value;
}

export function parseCookies(
  cookieHeader: string | undefined | null,
  options: ParseOptions = {}
): ParsedCookies {
  const { decode = true, sanitize = true, maxCookies = MAX_COOKIES_PER_DOMAIN } = options;
  const cookies = Object.create(NULL_PROTO) as ParsedCookies;

  if (!cookieHeader || typeof cookieHeader !== 'string' || maxCookies <= 0) {
    return cookies;
  }

  const len = cookieHeader.length;
  let pos = 0;
  let count = 0;

  while (pos < len) {
    let semi = cookieHeader.indexOf(';', pos);
    if (semi === -1) semi = len;

    const eq = cookieHeader.indexOf('=', pos);
    if (eq > pos && eq < semi) {
      let nStart = pos;
      while (nStart < eq && isTrimSpace(cookieHeader.charCodeAt(nStart))) nStart++;
      let nEnd = eq;
      while (nEnd > nStart && isTrimSpace(cookieHeader.charCodeAt(nEnd - 1))) nEnd--;

      if (nEnd > nStart) {
        const name = cookieHeader.slice(nStart, nEnd);
        // First occurrence wins (per RFC 6265)
        if (!Object.hasOwn(cookies, name)) {
          let vStart = eq + 1;
          while (vStart < semi && isTrimSpace(cookieHeader.charCodeAt(vStart))) vStart++;
          let vEnd = semi;
          while (vEnd > vStart && isTrimSpace(cookieHeader.charCodeAt(vEnd - 1))) vEnd--;

          if (
            vEnd - vStart >= 2 &&
            cookieHeader.charCodeAt(vStart) === 0x22 &&
            cookieHeader.charCodeAt(vEnd - 1) === 0x22
          ) {
            vStart++;
            vEnd--;
          }

          cookies[name] = decodeAndSanitize(
            cookieHeader.slice(vStart, vEnd),
            decode,
            sanitize
          );
          count++;
          if (count >= maxCookies) break;
        }
      }
    }

    pos = semi + 1;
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
  if (!cookieHeader || typeof cookieHeader !== 'string' || !name) {
    return undefined;
  }
  const { decode = true, sanitize = true, maxCookies = MAX_COOKIES_PER_DOMAIN } = options;
  if (maxCookies <= 0) return undefined;

  const len = cookieHeader.length;
  let pos = 0;
  let distinctCount = 0;
  let seen: Set<string> | undefined;

  while (pos < len) {
    let semi = cookieHeader.indexOf(';', pos);
    if (semi === -1) semi = len;

    const eq = cookieHeader.indexOf('=', pos);
    if (eq > pos && eq < semi) {
      let nStart = pos;
      while (nStart < eq && isTrimSpace(cookieHeader.charCodeAt(nStart))) nStart++;
      let nEnd = eq;
      while (nEnd > nStart && isTrimSpace(cookieHeader.charCodeAt(nEnd - 1))) nEnd--;

      if (nEnd > nStart) {
        const curName = cookieHeader.slice(nStart, nEnd);
        if (curName === name) {
          let vStart = eq + 1;
          while (vStart < semi && isTrimSpace(cookieHeader.charCodeAt(vStart))) vStart++;
          let vEnd = semi;
          while (vEnd > vStart && isTrimSpace(cookieHeader.charCodeAt(vEnd - 1))) vEnd--;

          if (
            vEnd - vStart >= 2 &&
            cookieHeader.charCodeAt(vStart) === 0x22 &&
            cookieHeader.charCodeAt(vEnd - 1) === 0x22
          ) {
            vStart++;
            vEnd--;
          }
          return decodeAndSanitize(cookieHeader.slice(vStart, vEnd), decode, sanitize);
        }

        if (seen === undefined) {
          seen = new Set<string>();
        }
        if (!seen.has(curName)) {
          seen.add(curName);
          distinctCount++;
          if (distinctCount >= maxCookies) return undefined;
        }
      }
    }

    pos = semi + 1;
  }

  return undefined;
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
  return getCookie(cookieHeader, name, { decode: false, sanitize: false }) !== undefined;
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
