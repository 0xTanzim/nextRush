const MAX_DECODER_CACHE = 16;
let utf8Decoder: TextDecoder | undefined;
const decoderCache = new Map<string, TextDecoder>();

export function decodeTextBytes(bytes: Uint8Array, encoding = 'utf-8'): string {
  if (encoding === 'utf-8' || encoding === 'utf8') {
    return (utf8Decoder ??= new TextDecoder('utf-8')).decode(bytes);
  }
  const cached = decoderCache.get(encoding);
  if (cached !== undefined) {
    decoderCache.delete(encoding);
    decoderCache.set(encoding, cached);
    return cached.decode(bytes);
  }
  const decoder = new TextDecoder(encoding);
  if (decoderCache.size >= MAX_DECODER_CACHE) {
    const oldest = decoderCache.keys().next().value;
    if (oldest !== undefined) decoderCache.delete(oldest);
  }
  decoderCache.set(encoding, decoder);
  return decoder.decode(bytes);
}
