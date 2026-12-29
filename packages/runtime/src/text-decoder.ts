import { getCachedDecoder } from '@nextrush/http-codec/text';

export function decodeTextBytes(bytes: Uint8Array, encoding = 'utf-8'): string {
  return getCachedDecoder(encoding).decode(bytes);
}
