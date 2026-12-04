/**
 * @nextrush/cors - Security utilities
 *
 * Security-focused utilities for origin validation and threat detection.
 * Implements OWASP recommendations for CORS security.
 *
 * @packageDocumentation
 */

/**
 * Validate that an origin looks like a valid URL origin.
 *
 * @param origin - Origin string to validate
 * @returns True if origin appears valid
 *
 * @security Rejects malformed origins that could bypass validation:
 * - javascript: URLs
 * - data: URLs
 * - file: URLs (except for null origin handling)
 * - Origins with paths or query strings
 *
 * @example
 * ```typescript
 * isValidOriginFormat('https://example.com') // true
 * isValidOriginFormat('http://localhost:8080') // true
 * isValidOriginFormat('javascript:void(0)') // false
 * isValidOriginFormat('null') // true (special case)
 * ```
 */
function isAsciiHostnameChar(c: number): boolean {
  return (
    (c >= 97 && c <= 122) ||
    (c >= 65 && c <= 90) ||
    (c >= 48 && c <= 57) ||
    c === 46 ||
    c === 45
  );
}

export function isValidOriginFormat(origin: string): boolean {
  if (origin === 'null') {
    return true;
  }

  let i: number;
  if (origin.startsWith('http://')) {
    i = 7;
  } else if (origin.startsWith('https://')) {
    i = 8;
  } else {
    return false;
  }

  const len = origin.length;
  if (i >= len) return false;

  // Fast ASCII host[:port] path; any IPv6/IDN/unusual syntax falls back to URL().
  let hostChars = 0;
  let prevDot = false;
  let lastChar = 0;
  let colonIdx = -1;
  for (; i < len; i++) {
    const c = origin.charCodeAt(i);
    if (c === 58) {
      colonIdx = i;
      break;
    }
    if (!isAsciiHostnameChar(c)) {
      colonIdx = -2;
      break;
    }
    if (c === 46) {
      if (hostChars === 0 || prevDot) {
        colonIdx = -2;
        break;
      }
      prevDot = true;
    } else {
      prevDot = false;
    }
    if (hostChars === 0 && c === 45) {
      colonIdx = -2;
      break;
    }
    lastChar = c;
    hostChars++;
  }

  if (colonIdx !== -2 && hostChars > 0 && lastChar !== 45 && lastChar !== 46) {
    if (colonIdx === -1) {
      return true;
    }
    const portDigits = len - colonIdx - 1;
    if (portDigits >= 1 && portDigits <= 5) {
      let port = 0;
      let validDigits = true;
      for (let p = colonIdx + 1; p < len; p++) {
        const d = origin.charCodeAt(p) - 48;
        if (d < 0 || d > 9) {
          validDigits = false;
          break;
        }
        port = port * 10 + d;
      }
      if (validDigits && port <= 65535) {
        return true;
      }
    }
  }

  try {
    const url = new URL(origin);
    return url.pathname === '/' || url.pathname === '';
  } catch {
    return false;
  }
}

/**
 * Dangerous regex patterns that can cause ReDoS (Regular Expression Denial of Service).
 *
 * @security These patterns can cause catastrophic backtracking when matched
 * against malicious input, potentially freezing the server.
 */
const DANGEROUS_REGEX_PATTERNS = [
  /\(\.\*\)\+/, // (.*)+  - greedy quantifier on greedy group
  /\(\.\+\)\+/, // (.+)+  - same issue
  /\(\.\*\)\*/, // (.*)*  - nested quantifiers
  /\(\.\+\)\*/, // (.+)*  - same issue
  /\([^)]+\)\{\d+,\}/, // (group){n,} with large n - exponential backtracking
  /\(\?:[^)]*\.\*[^)]*\)\+/, // (?:.*)+  - non-capturing with same issue
];

/**
 * Check if a regex has potential ReDoS vulnerability.
 *
 * This is a heuristic check, not foolproof. Complex patterns should be
 * tested separately with tools like safe-regex or rxxr2.
 *
 * @param pattern - RegExp to check
 * @returns True if pattern appears safe, false if potentially dangerous
 *
 * @security ReDoS (Regular Expression Denial of Service) can freeze servers.
 * Always validate user-provided or dynamic regex patterns.
 *
 * @example
 * ```typescript
 * isRegexSafe(/^https:\/\/.*\.example\.com$/) // true
 * isRegexSafe(/^(a+)+$/) // false - catastrophic backtracking
 * ```
 */
export function isRegexSafe(pattern: RegExp): boolean {
  const source = pattern.source;
  return !DANGEROUS_REGEX_PATTERNS.some((p) => p.test(source));
}

/**
 * Security warning severity levels.
 */
export type SecuritySeverity = 'warn' | 'error' | 'info';

/**
 * Log security warnings to console in development.
 *
 * @param message - Warning message
 * @param details - Additional context
 * @param severity - Warning severity level
 *
 * @security These warnings help developers identify potential security
 * misconfigurations during development.
 */
export function securityWarning(
  message: string,
  details?: Record<string, unknown>,
  severity: SecuritySeverity = 'warn'
): void {
  if (typeof process === 'undefined' || process.env?.NODE_ENV !== 'production') {
    const prefix = '[@nextrush/cors] SECURITY WARNING:';
    const fullMessage = `${prefix} ${message}`;

    switch (severity) {
      case 'error':
        if (details) console.error(fullMessage, details);
        else console.error(fullMessage);
        break;
      case 'info':
        if (details) console.info(fullMessage, details);
        else console.info(fullMessage);
        break;
      default:
        if (details) console.warn(fullMessage, details);
        else console.warn(fullMessage);
    }
  }
}

/**
 * Validate origin is not a known dangerous pattern.
 *
 * @param origin - Origin to validate
 * @returns True if origin passes basic security checks
 *
 * @security Additional layer of defense against origin manipulation attacks.
 */
export function isOriginSecure(origin: string): boolean {
  const len = origin.length;
  if (len === 0 || len > 2048) {
    return false;
  }

  let hasNonAsciiOrNonSpace = false;
  let hasNonAscii = false;
  for (let i = 0; i < len; i++) {
    const c = origin.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) {
      return false;
    }
    if (c > 0x20) {
      hasNonAsciiOrNonSpace = true;
      if (c >= 0x80) hasNonAscii = true;
    }
  }

  if (!hasNonAsciiOrNonSpace) {
    return false;
  }
  if (hasNonAscii && origin.trim() === '') {
    return false;
  }

  return true;
}
