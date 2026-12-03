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

/**
 * Boot-initialized RFC 9110 §5.6.2 (`tchar`) lookup table (256 bytes = 4 L1 cache lines).
 * Stores 1 for valid token chars and 0 otherwise, allowing a single zero-check branch.
 */
const HEADER_TOKEN_LUT = new Uint8Array(256);
for (const ch of "!#$%&'*+-.^_`|~") {
  HEADER_TOKEN_LUT[ch.charCodeAt(0)] = 1;
}
for (let c = 0x30; c <= 0x39; c++) HEADER_TOKEN_LUT[c] = 1; // 0-9
for (let c = 0x41; c <= 0x5a; c++) HEADER_TOKEN_LUT[c] = 1; // A-Z
for (let c = 0x61; c <= 0x7a; c++) HEADER_TOKEN_LUT[c] = 1; // a-z

function throwInvalidHeader(kind: 'field' | 'value'): never {
  throw new HeaderValidationError(`Header ${kind} contains invalid characters`);
}

function assertValueChars(value: string, len: number): void {
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    // WHY: Register-only range test for [0x20..0x7e] (99.9% printable ASCII) avoids L1D LUT loads;
    // falls back only for HTAB (0x09), obs-text (0x80..0xff), or illegal control/DEL/>0xff chars.
    if (((c - 0x20) >>> 0) < 0x5f) continue;
    if (c !== 0x09 && ((c - 0x80) >>> 0) >= 0x80) {
      throwInvalidHeader('value');
    }
  }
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

  // WHY: Issue boundary char loads in parallel (ILP) before branching; avoids two serial stalls.
  const first = value.charCodeAt(0);
  const last = value.charCodeAt(len - 1);
  if (first === 0x20 || first === 0x09 || last === 0x20 || last === 0x09) {
    throwInvalidHeader('value');
  }
  assertValueChars(value, len);
}

function assertValueArray(items: string[]): void {
  for (const item of items) {
    assertValueGrammar(item);
  }
}

function assertFieldName(field: string): void {
  const fieldLen = field.length;
  if (fieldLen === 0) throwInvalidHeader('field');
  for (let i = 0; i < fieldLen; i++) {
    const c = field.charCodeAt(i);
    // WHY: c <= 0x7f guarantees [0..127] inside 256-byte Uint8Array; `=== 0` avoids `?? 0` and `!`.
    if (c > 0x7f || HEADER_TOKEN_LUT[c] === 0) {
      throwInvalidHeader('field');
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
  assertFieldName(field);
  if (typeof value === 'string') {
    assertValueGrammar(value);
  } else if (typeof value !== 'number') {
    assertValueArray(value);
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
