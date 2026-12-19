const DECODER_LABELS: Readonly<Record<string, string>> = {
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'utf-16le': 'utf-16le',
  utf16le: 'utf-16le',
  'ucs-2': 'utf-16le',
  ucs2: 'utf-16le',
  latin1: 'iso-8859-1',
  binary: 'iso-8859-1',
  'iso-8859-1': 'iso-8859-1',
  ascii: 'ascii',
};

const MAX_DECODER_CACHE = 16;

const UTF8_DECODER = new TextDecoder('utf-8');

const decoderCache = new Map<string, TextDecoder>();

export function getDecoder(label: string): TextDecoder {
  if (label === 'utf-8') return UTF8_DECODER;

  const cached = decoderCache.get(label);
  if (cached !== undefined) {
    decoderCache.delete(label);
    decoderCache.set(label, cached);
    return cached;
  }

  const decoder = new TextDecoder(label);
  if (decoderCache.size >= MAX_DECODER_CACHE) {
    const oldest = decoderCache.keys().next();
    if (oldest.done !== true) decoderCache.delete(oldest.value);
  }
  decoderCache.set(label, decoder);
  return decoder;
}

function decoderFor(charset: string): TextDecoder {
  return getDecoder(DECODER_LABELS[charset.toLowerCase()] ?? 'utf-8');
}

const UTF8_BOM = '\uFEFF';

export function bufferToString(bytes: Uint8Array, charset = 'utf-8'): string {
  if (bytes.length === 0) {
    return '';
  }
  if (
    (charset === 'utf-8' || charset === 'utf8' || charset.toLowerCase() === 'utf-8') &&
    typeof Buffer !== 'undefined' &&
    Buffer.isBuffer(bytes)
  ) {
    const decoded = bytes.toString('utf8');
    return decoded.startsWith(UTF8_BOM) ? decoded.slice(1) : decoded;
  }
  return decoderFor(charset).decode(bytes);
}

export function concatBuffers(chunks: Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }

  if (chunks.length === 1) {
    return chunks[0] ?? new Uint8Array(0);
  }

  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function toRawBody(bytes: Uint8Array): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return bytes;
}
