/**
 * @nextrush/runtime - Bounded cached TextDecoder helper
 *
 * @packageDocumentation
 */

let utf8Decoder: TextDecoder | undefined;
let lastEncoding = '';
let lastDecoder: TextDecoder | undefined;

export function decodeTextBytes(bytes: Uint8Array, encoding = 'utf-8'): string {
  if (encoding === 'utf-8' || encoding === 'utf8') {
    return (utf8Decoder ??= new TextDecoder('utf-8')).decode(bytes);
  }
  if (encoding !== lastEncoding || lastDecoder === undefined) {
    lastEncoding = encoding;
    lastDecoder = new TextDecoder(encoding);
  }
  return lastDecoder.decode(bytes);
}
