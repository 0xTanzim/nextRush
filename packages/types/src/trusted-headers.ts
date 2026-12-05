/**
 * Internal trusted-header batching contract shared by `@nextrush/runtime`,
 * platform adapters, and header-setting middlewares.
 *
 * @internal
 */
export const SET_TRUSTED_HEADERS = Symbol.for('nr.th');

/**
 * 32-bit header bloom-filter bit for fast duplicate/skip checks on hot response headers.
 *
 * @internal
 */
export function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}
