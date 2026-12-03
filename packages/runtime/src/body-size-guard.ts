/**
 * @nextrush/runtime — UTF-8 size bounds for a decoded body.
 *
 * @remarks
 * Kept separate from {@link WebBodySource} so the bounds can be tested as pure
 * functions and so the size logic stays out of an already large class.
 *
 * @packageDocumentation
 */

/**
 * Whether a decoded string exceeds a UTF-8 byte limit.
 *
 * @param text - Decoded body.
 * @param limit - Maximum allowed UTF-8 byte length.
 * @returns `true` when the encoded form is larger than `limit`.
 *
 * @remarks
 * A UTF-16 code unit encodes to at least one and at most three UTF-8 bytes, so
 * `text.length` is a lower bound and `text.length * 3` an upper bound on the
 * encoded size. The exact encoding runs only when the limit falls between the
 * two bounds, which keeps the common ASCII case free of extra work.
 */
/**
 * Zero-allocation UTF-8 byte-length scanner matching `TextEncoder.encode(text).byteLength`
 * identically (including 3-byte `U+FFFD` replacement on lone surrogates) with optional
 * early bailout when exceeding `limit`.
 */
function scanUtf8Bytes(text: string, limit: number): number {
  const len = text.length;
  let bytes = 0;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      bytes += 1;
    } else if (c < 0x800) {
      bytes += 2;
    } else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      i + 1 < len &&
      (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00
    ) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
    if (bytes > limit) return bytes;
  }
  return bytes;
}

export function exceedsUtf8Limit(text: string, limit: number): boolean {
  if (text.length > limit) return true;
  if (text.length * 3 <= limit) return false;
  return scanUtf8Bytes(text, limit) > limit;
}

/**
 * Exact UTF-8 byte length of a decoded string without allocating a `Uint8Array` copy.
 */
export function utf8ByteLength(text: string): number {
  return scanUtf8Bytes(text, Infinity);
}
