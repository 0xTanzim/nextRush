/**
 * @nextrush/form-data - Boundary Scanner
 *
 * Boyer-Moore-Horspool-based byte sequence scanner for finding
 * multipart boundaries in binary data streams.
 *
 * Works exclusively with Uint8Array — no Node.js dependencies.
 *
 * @packageDocumentation
 */

/**
 * Result of a boundary search within a chunk.
 */
export interface ScanResult {
  /** Index where the boundary starts, or -1 if not found */
  readonly index: number;
  /** Whether this is the final boundary (ends with `--`) */
  readonly isFinal: boolean;
}

interface CachedBoundaryData {
  readonly pattern: Uint8Array;
  readonly firstPattern: Uint8Array;
  readonly skipTable: Uint8Array;
}

const SCANNER_ENCODER = new TextEncoder();
const SCANNER_CACHE = new Map<string, CachedBoundaryData>();
const MAX_CACHED_BOUNDARIES = 16;

function getOrBuildBoundaryData(boundary: string): CachedBoundaryData {
  const cached = SCANNER_CACHE.get(boundary);
  if (cached !== undefined) return cached;

  // `\r\n--<boundary>` for subsequent boundaries; subarray(2) is `--<boundary>` for the first.
  const pattern = SCANNER_ENCODER.encode(`\r\n--${boundary}`);
  const entry: CachedBoundaryData = {
    pattern,
    firstPattern: pattern.subarray(2),
    skipTable: buildSkipTable(pattern),
  };

  if (SCANNER_CACHE.size >= MAX_CACHED_BOUNDARIES) {
    const oldest = SCANNER_CACHE.keys().next().value;
    if (oldest !== undefined) SCANNER_CACHE.delete(oldest);
  }
  SCANNER_CACHE.set(boundary, entry);
  return entry;
}

/**
 * Finds multipart boundary markers in binary data.
 *
 * Uses Boyer-Moore-Horspool with tail/head guards on Uint8Array — portable across all runtimes.
 */
export class BoundaryScanner {
  private readonly pattern: Uint8Array;
  /** Initial boundary without leading `\r\n`: `--<boundary>` */
  readonly firstPattern: Uint8Array;
  private readonly skipTable: Uint8Array;

  constructor(boundary: string) {
    const data = getOrBuildBoundaryData(boundary);
    this.pattern = data.pattern;
    this.firstPattern = data.firstPattern;
    this.skipTable = data.skipTable;
  }

  /** Length of the boundary pattern */
  get length(): number {
    return this.pattern.length;
  }

  /**
   * Search for the boundary pattern within `data`, starting at `offset`.
   *
   * @returns The byte offset where the boundary starts, or -1 if not found.
   */
  indexOf(data: Uint8Array, offset = 0): number {
    return boyerMooreHorspool(data, this.pattern, this.skipTable, offset);
  }

  /**
   * Check whether `data` at `offset` is followed by `--` (final boundary).
   *
   * A final boundary looks like `\r\n--<boundary>--`.
   */
  isFinalBoundary(data: Uint8Array, boundaryEnd: number): boolean {
    return (
      boundaryEnd + 1 < data.length &&
      data[boundaryEnd] === 0x2d && // '-'
      data[boundaryEnd + 1] === 0x2d // '-'
    );
  }
}

function buildSkipTable(pattern: Uint8Array): Uint8Array {
  const len = pattern.length;
  const table = new Uint8Array(256).fill(len);

  for (let i = 0; i < len - 1; i++) {
    table[pattern[i]!] = len - 1 - i;
  }

  return table;
}

function boyerMooreHorspool(
  data: Uint8Array,
  pattern: Uint8Array,
  skipTable: Uint8Array,
  offset: number
): number {
  const dataLen = data.length;
  const pLen = pattern.length;

  if (pLen === 0) return offset;
  if (dataLen - offset < pLen) return -1;

  const lastIdx = pLen - 1;
  const lastByte = pattern[lastIdx]!;
  if (pLen === 1) {
    for (let i = offset; i < dataLen; i++) {
      if (data[i] === lastByte) return i;
    }
    return -1;
  }

  const prevByte = pattern[lastIdx - 1]!;
  const firstByte = pattern[0]!;
  let i = offset + lastIdx;

  while (i < dataLen) {
    const b = data[i]!;
    if (b === lastByte && data[i - 1] === prevByte && data[i - lastIdx] === firstByte) {
      let j = lastIdx - 2;
      let k = i - 2;
      while (j > 0 && data[k] === pattern[j]) {
        j--;
        k--;
      }
      if (j <= 0) return i - lastIdx;
    }
    i += skipTable[b]!;
  }

  return -1;
}
