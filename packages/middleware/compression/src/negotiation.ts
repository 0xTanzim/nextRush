import { ENCODING_PRIORITY } from './constants.js';
import type {
  AcceptEncodingEntry,
  CompressionEncoding,
  CompressionOptions,
  NegotiationResult,
} from './types.js';

const ENCODING_RANK: Record<string, number> = Object.create(null) as Record<string, number>;
for (const [index, encoding] of ENCODING_PRIORITY.entries()) {
  ENCODING_RANK[encoding] = index;
}

export function parseAcceptEncoding(header: string | null | undefined): AcceptEncodingEntry[] {
  if (!header) {
    return [];
  }

  const entries: AcceptEncodingEntry[] = [];

  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    const [encoding, ...params] = trimmed.split(';');
    if (!encoding) continue;

    const encodingName = encoding.trim().toLowerCase();
    if (!encodingName) continue;

    let quality = 1.0;
    for (const param of params) {
      const match = /^q\s*=\s*([\d.]+)$/i.exec(param.trim());
      if (match?.[1]) {
        const parsed = parseFloat(match[1]);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          quality = parsed;
        }
      }
    }

    if (quality > 0) entries.push({ encoding: encodingName, quality });
  }

  return entries.sort((a, b) => {
    if (b.quality !== a.quality) {
      return b.quality - a.quality;
    }
    const aPriority = ENCODING_RANK[a.encoding] ?? -1;
    const bPriority = ENCODING_RANK[b.encoding] ?? -1;
    return bPriority - aPriority;
  });
}

function parseExcludedEncodings(header: string | null | undefined): Set<string> {
  const excluded = new Set<string>();
  for (const part of header?.split(',') ?? []) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (name && params.some((param) => /^q\s*=\s*0(?:\.0*)?$/.test(param.trim()))) excluded.add(name.trim());
  }
  return excluded;
}

export function isEncodingAccepted(header: string | null | undefined, encoding: string): boolean {
  if (!header) return false;

  const normalizedEncoding = encoding.toLowerCase();
  const excluded = parseExcludedEncodings(header);
  if (excluded.has(normalizedEncoding)) return false;

  const entries = parseAcceptEncoding(header);
  return entries.some((entry) => entry.encoding === normalizedEncoding || entry.encoding === '*');
}

export function getEncodingQuality(header: string | null | undefined, encoding: string): number {
  if (!header) return 0;

  const normalizedEncoding = encoding.toLowerCase();
  const excluded = parseExcludedEncodings(header);
  if (excluded.has(normalizedEncoding)) return 0;

  const entries = parseAcceptEncoding(header);

  const exactMatch = entries.find((entry) => entry.encoding === normalizedEncoding);
  if (exactMatch) return exactMatch.quality;

  const wildcardMatch = entries.find((entry) => entry.encoding === '*');
  if (wildcardMatch) return wildcardMatch.quality;

  return 0;
}

export function negotiateEncoding(
  acceptEncoding: string | null | undefined,
  options: Pick<CompressionOptions, 'brotli' | 'gzip' | 'deflate'>
): NegotiationResult {
  const accepted = parseAcceptEncoding(acceptEncoding);
  const excluded = parseExcludedEncodings(acceptEncoding);

  if (accepted.length === 0) {
    return { encoding: null, accepted };
  }

  const serverSupported = new Set<string>();
  if (options.brotli !== false) serverSupported.add('br');
  if (options.gzip !== false) serverSupported.add('gzip');
  if (options.deflate !== false) serverSupported.add('deflate');

  for (const entry of accepted) {
    if (entry.encoding === '*') {
      if (serverSupported.has('br') && !excluded.has('br')) {
        return { encoding: 'br', accepted };
      }
      if (serverSupported.has('gzip') && !excluded.has('gzip')) {
        return { encoding: 'gzip', accepted };
      }
      if (serverSupported.has('deflate') && !excluded.has('deflate')) {
        return { encoding: 'deflate', accepted };
      }
      continue;
    }
    if (serverSupported.has(entry.encoding)) {
      return {
        encoding: entry.encoding as CompressionEncoding,
        accepted,
      };
    }

  }

  return { encoding: null, accepted };
}

const SELECT_CACHE_MAX = 64;
const SELECT_CACHES: readonly Map<string, CompressionEncoding | null>[] = Array.from(
  { length: 8 },
  () => new Map<string, CompressionEncoding | null>()
);

export function selectEncoding(
  acceptEncoding: string | null | undefined,
  options: Pick<CompressionOptions, 'brotli' | 'gzip' | 'deflate'>
): CompressionEncoding | null {
  if (!acceptEncoding) return null;
  const allowBr = options.brotli !== false;
  const allowGzip = options.gzip !== false;
  const allowDeflate = options.deflate !== false;
  if (!acceptEncoding.includes(';')) {
    if (
      allowBr &&
      (acceptEncoding === 'br' ||
        acceptEncoding === 'br, gzip, deflate' ||
        acceptEncoding === 'gzip, deflate, br' ||
        acceptEncoding === 'gzip, deflate, br, zstd')
    ) {
      return 'br';
    }
    if (
      allowGzip &&
      (acceptEncoding === 'gzip' ||
        acceptEncoding === 'gzip, deflate' ||
        acceptEncoding === 'br, gzip, deflate' ||
        acceptEncoding === 'gzip, deflate, br' ||
        acceptEncoding === 'gzip, deflate, br, zstd')
    ) {
      return 'gzip';
    }
    if (allowDeflate && acceptEncoding === 'deflate') {
      return 'deflate';
    }
  }
  const mask = (allowBr ? 4 : 0) | (allowGzip ? 2 : 0) | (allowDeflate ? 1 : 0);
  const cache = SELECT_CACHES[mask]!;
  const cached = cache.get(acceptEncoding);
  if (cached !== undefined) return cached;
  const resolved = negotiateEncoding(acceptEncoding, options).encoding;
  if (cache.size >= SELECT_CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(acceptEncoding, resolved);
  return resolved;
}

export function acceptsCompression(header: string | null | undefined): boolean {
  if (!header) return false;

  const entries = parseAcceptEncoding(header);

  return entries.some(
    (entry) =>
      entry.encoding === 'gzip' ||
      entry.encoding === 'deflate' ||
      entry.encoding === 'br' ||
      entry.encoding === '*'
  );
}

export function getAcceptedEncodings(header: string | null | undefined): CompressionEncoding[] {
  if (!header) return [];

  const entries = parseAcceptEncoding(header);
  const compressionEncodings: CompressionEncoding[] = [];

  for (const entry of entries) {
    if (entry.encoding === 'gzip' || entry.encoding === 'deflate' || entry.encoding === 'br') {
      compressionEncodings.push(entry.encoding);
    } else if (entry.encoding === '*') {
      return ['br', 'gzip', 'deflate'];
    }
  }

  return compressionEncodings;
}
