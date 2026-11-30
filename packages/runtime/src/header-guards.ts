/**
 * @nextrush/runtime - Shared HTTP response guards
 *
 * The grammars and the body-suppression rule are defined once and reused by
 * every adapter's `set()` and by both response families, so a header or status
 * can never be validated in one place and accepted in another.
 *
 * @packageDocumentation
 */

import { HeaderValidationError } from '@nextrush/errors';

/** Bit flags packed into a single 256-byte lookup table (4 L1 cache lines). */
const TCHAR_BIT = 0x01;
const VALUE_BIT = 0x02;

/**
 * Boot-initialized RFC 9110 §5.6.2 (`tchar`) and §5.5 (`field-value`) lookup table.
 * Replaces three RegExp matches and four string scans per header write with a
 * single 1-byte indexed load per character.
 */
const HEADER_CHAR_LUT = new Uint8Array(256);
for (const ch of "!#$%&'*+-.^_`|~") {
  HEADER_CHAR_LUT[ch.charCodeAt(0)] = TCHAR_BIT;
}
for (let c = 0x30; c <= 0x39; c++) HEADER_CHAR_LUT[c] = TCHAR_BIT; // 0-9
for (let c = 0x41; c <= 0x5a; c++) HEADER_CHAR_LUT[c] = TCHAR_BIT; // A-Z
for (let c = 0x61; c <= 0x7a; c++) HEADER_CHAR_LUT[c] = TCHAR_BIT; // a-z

HEADER_CHAR_LUT[0x09] = (HEADER_CHAR_LUT[0x09] ?? 0) | VALUE_BIT; // HTAB
for (let c = 0x20; c <= 0x7e; c++) {
  HEADER_CHAR_LUT[c] = (HEADER_CHAR_LUT[c] ?? 0) | VALUE_BIT; // VCHAR + SP
}
for (let c = 0x80; c <= 0xff; c++) {
  HEADER_CHAR_LUT[c] = (HEADER_CHAR_LUT[c] ?? 0) | VALUE_BIT; // obs-text
}

/**
 * Validate one header value string against the RFC 9110 field-value
 * grammar (SEC-12): no control characters (NUL, DEL, C0 controls), no
 * leading/trailing whitespace, no embedded CR/LF (which also catches
 * obs-fold, a CRLF followed by whitespace).
 */
function assertValueGrammar(value: string): void {
  const len = value.length;
  if (len === 0) return;

  const first = value.charCodeAt(0);
  if (first === 0x20 || first === 0x09) {
    throw new HeaderValidationError('Header value contains invalid characters');
  }
  const last = value.charCodeAt(len - 1);
  if (last === 0x20 || last === 0x09) {
    throw new HeaderValidationError('Header value contains invalid characters');
  }
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c > 0xff || ((HEADER_CHAR_LUT[c] ?? 0) & VALUE_BIT) === 0) {
      throw new HeaderValidationError('Header value contains invalid characters');
    }
  }
}

/**
 * Guard a header field/value against the full RFC 9110 field grammar
 * (SEC-12), not only CRLF injection.
 *
 * @remarks
 * Shared by every adapter's `set()` so the guard — and its error messages —
 * cannot drift. Validates the field name against the `token` grammar
 * (rejecting separators, whitespace, and control characters, not only
 * `:`/CR/LF) and each value against the field-value grammar (rejecting
 * control characters, leading/trailing whitespace, and obs-fold). Numeric
 * values are always safe. Array values are validated element-wise — a
 * single invalid element rejects the whole write, per the framework's
 * fail-closed rule (`security-boundaries` capability).
 *
 * @param field - Header field name.
 * @param value - Header value (string, number, or array of strings).
 * @throws {HeaderValidationError} If the field or any value violates the
 *   grammar.
 */
export function assertHeaderSafe(field: string, value: string | number | string[]): void {
  const fieldLen = field.length;
  if (fieldLen === 0) {
    throw new HeaderValidationError('Header field contains invalid characters');
  }
  for (let i = 0; i < fieldLen; i++) {
    const c = field.charCodeAt(i);
    if (c > 0x7f || ((HEADER_CHAR_LUT[c] ?? 0) & TCHAR_BIT) === 0) {
      throw new HeaderValidationError('Header field contains invalid characters');
    }
  }
  if (typeof value === 'string') {
    assertValueGrammar(value);
  } else if (Array.isArray(value)) {
    for (const v of value) {
      assertValueGrammar(v);
    }
  }
}

/**
 * Whether the response must not carry a body per HTTP semantics.
 *
 * @remarks
 * HEAD requests, 204 No Content, 304 Not Modified, and 1xx informational
 * responses never include a body (RFC 7231). Shared by the Web response builder
 * and the Node context so suppression is defined once.
 *
 * @param method - The (upper-cased) request method.
 * @param status - The response status code.
 */
export function isBodylessResponse(method: string, status: number): boolean {
  return method === 'HEAD' || status === 204 || status === 304 || (status >= 100 && status < 200);
}
