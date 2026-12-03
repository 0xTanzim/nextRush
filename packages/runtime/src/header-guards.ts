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
const H_TOKEN = 1;
const H_VALUE = 2;

const HEADER_CHAR_LUT = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  if (c === 9 || (c >= 0x20 && c !== 0x7f)) HEADER_CHAR_LUT[c] = H_VALUE;
  if ((c > 47 && c < 58) || (c > 64 && c < 91) || (c > 96 && c < 123)) {
    HEADER_CHAR_LUT[c] = H_TOKEN | H_VALUE;
  }
}
for (const ch of "!#$%&'*+-.^_`|~") {
  HEADER_CHAR_LUT[ch.charCodeAt(0)] = H_TOKEN | H_VALUE;
}

function throwInvalidHeader(kind: 'field' | 'value'): never {
  throw new HeaderValidationError(`Header ${kind} contains invalid characters`);
}

function assertValueGrammar(value: string): void {
  const len = value.length;
  if (len === 0) return;

  const first = value.charCodeAt(0);
  const last = value.charCodeAt(len - 1);
  if (first === 0x20 || first === 0x09 || last === 0x20 || last === 0x09) {
    throwInvalidHeader('value');
  }
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c > 0xff || ((HEADER_CHAR_LUT[c] ?? 0) & H_VALUE) === 0) {
      throwInvalidHeader('value');
    }
  }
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
    if (c > 0x7f || ((HEADER_CHAR_LUT[c] ?? 0) & H_TOKEN) === 0) {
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
