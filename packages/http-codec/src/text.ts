const DOT = 0x2e;
const SLASH = 0x2f;
const PERCENT = 0x25;
const HEX_TWO = 0x32;
const LOWER_E = 0x65;

function isDotComponent(path: string, start: number, end: number): boolean {
  let dots = 0;
  let i = start;

  while (i < end) {
    const code = path.charCodeAt(i);
    if (code === DOT) {
      dots++;
      i++;
      continue;
    }
    if (code === PERCENT && i + 3 <= end) {
      const h1 = path.charCodeAt(i + 1) | 0x20;
      const h2 = path.charCodeAt(i + 2) | 0x20;
      if (h1 === HEX_TWO && h2 === LOWER_E) {
        dots++;
        i += 3;
        continue;
      }
      if ((h1 === HEX_TWO && h2 === 0x66) || (h1 === 0x35 && h2 === 0x63)) {
        return dots === 1 || dots === 2;
      }
    }
    return false;
  }

  return dots === 1 || dots === 2;
}

export function hasDotSegment(path: string): boolean {
  const len = path.length;
  let segStart = 0;

  for (let i = 0; i <= len; i++) {
    const code = i < len ? path.charCodeAt(i) : SLASH;
    if (code === 0x00 || code === 0x5c) return true;
    if (code === PERCENT && i + 2 < len) {
      const h1 = path.charCodeAt(i + 1) | 0x20;
      const h2 = path.charCodeAt(i + 2) | 0x20;
      if (
        (h1 === 0x30 && h2 === 0x30) ||
        (h1 === 0x63 && (h2 === 0x30 || h2 === 0x31)) ||
        (h1 === 0x35 && h2 === 0x63)
      ) {
        return true;
      }
      if (h1 === 0x32 && h2 === 0x66) {
        const segLen = i - segStart;
        if (segLen !== 0) {
          const first = path.charCodeAt(segStart);
          if ((first === DOT || first === PERCENT) && isDotComponent(path, segStart, i)) return true;
        }
        segStart = i + 3;
        i += 2;
        continue;
      }
    }
    if (code !== SLASH) continue;

    const segLen = i - segStart;
    if (segLen !== 0) {
      const first = path.charCodeAt(segStart);
      if ((first === DOT || first === PERCENT) && isDotComponent(path, segStart, i)) return true;
    }
    segStart = i + 1;
  }

  return false;
}

export function hasDotDotSegment(value: string): boolean {
  return value.split(/[\\/]/).includes('..');
}

export function hasTraversalSegment(value: string): boolean {
  if (hasDotDotSegment(value)) return true;
  if (value.includes('%')) {
    let decoded = value;
    for (let pass = 0; pass < 3; pass++) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
      if (hasDotDotSegment(decoded)) return true;
    }
  }
  return false;
}

const HTML_ESCAPE_RE = /[&<>"'`]/;

export function escapeHtml(value: string): string {
  if (!HTML_ESCAPE_RE.test(value)) return value;
  let out = '', last = 0, i = 0;
  for (; i < value.length; i++) {
    const c = value.charCodeAt(i);
    const esc =
      c === 38 ? '&amp;' : c === 60 ? '&lt;' : c === 62 ? '&gt;' :
      c === 34 ? '&quot;' : c === 39 ? '&#39;' : c === 96 ? '&#96;' : '';
    if (esc) { out += value.slice(last, i) + esc; last = i + 1; }
  }
  return out + value.slice(last);
}

export function isValidUuid(value: string): boolean {
  if (
    value.length !== 36 ||
    value.charCodeAt(8) !== 0x2d ||
    value.charCodeAt(13) !== 0x2d ||
    value.charCodeAt(18) !== 0x2d ||
    value.charCodeAt(23) !== 0x2d
  ) {
    return false;
  }
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) continue;
    if (!isHexCharCode(value.charCodeAt(i))) return false;
  }
  return true;
}

export function safeDecodeURIComponent(str: string): string {
  if (!str.includes('%') && !str.includes('+')) return str;
  try {
    return decodeURIComponent(str.includes('+') ? str.replace(/\+/g, ' ') : str);
  } catch {
    return str;
  }
}

export function safeDecodeSegment(seg: string): string | undefined {
  if (!seg.includes('%')) return undefined;
  try {
    const decoded = decodeURIComponent(seg);
    return decoded === seg ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
      ? undefined
      : decoded;
  } catch {
    return undefined;
  }
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === SLASH) start++;
  while (end > start && value.charCodeAt(end - 1) === SLASH) end--;
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

export function joinNormalizedPath(base: string, sub: string): string {
  const b = trimSlashes(base);
  const s = trimSlashes(sub);
  if (b.length === 0 && s.length === 0) return '/';
  if (b.length === 0) return `/${s}`;
  if (s.length === 0) return `/${b}`;
  return `/${b}/${s}`;
}

const MAX_DECODER_CACHE = 16;
let utf8Decoder: TextDecoder | undefined;
const decoderCache = new Map<string, TextDecoder>();

export function setBoundedLru<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number,
): void {
  if (maxEntries <= 0) return;
  if (cache.has(key)) {
    cache.delete(key);
    cache.set(key, value);
    return;
  }
  while (cache.size >= maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(key, value);
}

export function getCachedDecoder(encoding = 'utf-8'): TextDecoder {
  if (encoding === 'utf-8' || encoding === 'utf8') {
    return (utf8Decoder ??= new TextDecoder('utf-8'));
  }
  const cached = decoderCache.get(encoding);
  if (cached !== undefined) {
    decoderCache.delete(encoding);
    decoderCache.set(encoding, cached);
    return cached;
  }
  const decoder = new TextDecoder(encoding);
  setBoundedLru(decoderCache, encoding, decoder, MAX_DECODER_CACHE);
  return decoder;
}

const SIZE_LIMIT_RE = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i;
const SIZE_UNITS: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
};

function badSizeLimit(limit: unknown, label: string): never {
  // ax-allow: web-spec
  throw new TypeError(
    `Invalid ${label} size limit: ${String(limit)}. Expected finite non-negative number or b/kb/mb/gb string.`
  );
}

export function parseSizeLimit(
  limit: number | string | undefined,
  defaultLimit: number,
  label = 'nextrush'
): number {
  if (limit === undefined) return defaultLimit;
  if (typeof limit === 'number') {
    if (!Number.isFinite(limit) || limit < 0) badSizeLimit(limit, label);
    return Math.floor(limit);
  }
  if (typeof limit !== 'string') badSizeLimit(limit, label);
  const match = SIZE_LIMIT_RE.exec(limit.trim());
  if (!match) badSizeLimit(limit, label);
  const value = Number.parseFloat(match[1] ?? '0');
  const multiplier = SIZE_UNITS[(match[2] ?? 'b').toLowerCase()];
  if (!Number.isFinite(value) || multiplier === undefined) badSizeLimit(limit, label);
  const bytes = Math.floor(value * multiplier);
  if (!Number.isFinite(bytes) || bytes < 0) badSizeLimit(limit, label);
  return bytes;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return String(bytes);
  if (bytes <= 0) return `${String(bytes)} B`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const base = 1024;
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(base)), units.length - 1);
  const value = bytes / Math.pow(base, exponent);
  const unit = units[exponent] ?? 'B';
  return `${value.toFixed(exponent === 0 ? 0 : 2)} ${unit}`;
}

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function isNodeReadable(
  value: unknown
): value is { pipe: (...args: unknown[]) => unknown } & AsyncIterable<unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { pipe?: unknown; [Symbol.asyncIterator]?: unknown };
  return (
    typeof candidate.pipe === 'function' &&
    typeof candidate[Symbol.asyncIterator] === 'function'
  );
}

export function readStreamBounded(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onExceed: (limit: number, actual: number) => Error,
): Promise<Uint8Array> {
  if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes) || maxBytes < 0) {
    // ax-allow: web-spec
    return Promise.reject(
      new RangeError(
        `readStreamBounded: maxBytes must be a finite non-negative number, got ${String(maxBytes)}`
      )
    );
  }
  const reader = stream.getReader();
  let first: Uint8Array | undefined;
  let chunks: Uint8Array[] | undefined;
  let total = 0;

  const fail = (err: unknown): Promise<never> =>
    reader
      .cancel()
      .catch(() => undefined)
      .then(() => {
        reader.releaseLock();
        throw err;
      });

  const onErr = (err: unknown): never => {
    reader.releaseLock();
    throw err;
  };

  const step = (res: { done: boolean; value?: Uint8Array }): Uint8Array | Promise<Uint8Array> => {
    if (res.done) {
      reader.releaseLock();
      if (chunks === undefined) return first ?? new Uint8Array(0);
      const result = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return result;
    }
    const value: unknown = res.value;
    if (!(value instanceof Uint8Array)) {
      // ax-allow: web-spec
      return fail(new TypeError('readStreamBounded: stream chunk must be a Uint8Array'));
    }
    total += value.byteLength;
    if (total > maxBytes) {
      return fail(onExceed(maxBytes, total));
    }
    if (first === undefined) {
      first = value;
    } else if (chunks === undefined) {
      chunks = [first, value];
    } else {
      chunks.push(value);
    }
    return reader.read().then(step, onErr);
  };

  return reader.read().then(step, onErr);
}

export function hasCtlChar(value: string, allowHtab = false): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) {
      if (allowHtab && c === 0x09) continue;
      return true;
    }
  }
  return false;
}

function safeDecodeSegments(value: string): string | undefined {
  if (!value.includes('%')) return undefined;
  const parts = value.split('/');
  let changed = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part.includes('%')) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return undefined;
    }
    if (decoded.includes('/') || decoded.includes('\\')) return undefined;
    if (decoded !== part) {
      parts[i] = decoded;
      changed = true;
    }
  }
  return changed ? parts.join('/') : undefined;
}

export function matchesSegmentPrefix(path: string, prefix: string): boolean {
  return (
    path.startsWith(prefix) &&
    (prefix.length >= path.length || path.charCodeAt(prefix.length) === SLASH)
  );
}

function isHexCharCode(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

export function encodeLiteralUriSpecials(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; ) {
    const code = value.charCodeAt(i);
    if (
      code === 0x25 &&
      i + 2 < value.length &&
      isHexCharCode(value.charCodeAt(i + 1)) &&
      isHexCharCode(value.charCodeAt(i + 2))
    ) {
      out += value.slice(i, i + 3);
      i += 3;
      continue;
    }
    if (code > 0x7f) {
      const cp = value.codePointAt(i) ?? code;
      out += encodeURI(String.fromCodePoint(cp));
      i += cp > 0xffff ? 2 : 1;
      continue;
    }
    out += encodeURI(value.charAt(i));
    i += 1;
  }
  return out;
}

function encodeUriPathAlias(value: string): string | undefined {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0x7f || code === 0x20) {
      try {
        return encodeLiteralUriSpecials(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function resolveMountPathEquivalence(
  path: string,
  prefix: string,
  caseSensitive: boolean
): string | undefined {
  const candidates: string[] = [prefix];
  const encodedPrefix = encodeUriPathAlias(prefix);
  if (encodedPrefix !== undefined) candidates.push(encodedPrefix);
  const decodedPrefix = safeDecodeSegments(prefix);
  if (decodedPrefix !== undefined) candidates.push(decodedPrefix);
  if (!caseSensitive) {
    const folded: string[] = [];
    for (const candidate of candidates) {
      const lower = candidate.toLowerCase();
      if (lower !== candidate && !candidates.includes(lower)) folded.push(lower);
    }
    for (const lower of folded) candidates.push(lower);
  }

  const matchPath = caseSensitive ? path : path.toLowerCase();
  let matched: string | undefined;
  for (const candidate of candidates) {
    if (matchesSegmentPrefix(matchPath, candidate)) {
      matched = candidate;
      break;
    }
  }
  if (matched === undefined) return undefined;

  let separators = 0;
  for (let i = 0; i < matched.length; i++) {
    if (matched.charCodeAt(i) === SLASH) separators += 1;
  }
  let idx = -1;
  for (let n = 0; n <= separators; n++) {
    idx = path.indexOf('/', idx + 1);
    if (idx === -1) return '/';
  }
  const remainder = path.slice(idx);
  return remainder === '' || remainder === '/' ? '/' : remainder;
}

export function normalizeAxExplainPath(rawPath: string): string {
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
    try {
      const parsed = new URL(rawPath).pathname;
      return parsed.length > 0 ? parsed : '/';
    } catch {
      const fallback = rawPath.split(/[?#]/, 1)[0];
      return fallback !== undefined && fallback.length > 0 ? fallback : '/';
    }
  }
  const bare = rawPath.split(/[?#]/, 1)[0] ?? '';
  return bare.length > 0 ? bare : '/';
}

export function* collectCollapsedDuplicatePaths(path: string): IterableIterator<string> {
  const segments = path.split('/').filter(Boolean);
  for (let w = 1; w <= Math.floor(segments.length / 2); w++) {
    for (let i = 0; i + 2 * w <= segments.length; i++) {
      let repeated = true;
      for (let k = 0; k < w; k++) {
        if (segments[i + k] !== segments[i + w + k]) {
          repeated = false;
          break;
        }
      }
      if (repeated) {
        yield '/' + [...segments.slice(0, i), ...segments.slice(i + w)].join('/');
      }
    }
  }
}
