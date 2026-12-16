import { collapseAndStrip, isProvablyLowerAscii } from './matching';

export interface CanonicalPaths {
  readonly path: string;
  readonly valuePath: string;
}

export interface CanonicalPathResult extends CanonicalPaths {
  readonly rejected: boolean;
}

const DOT = 0x2e;
const SLASH = 0x2f;
const PERCENT = 0x25;
const HEX_TWO = 0x32;
const LOWER_E = 0x65;
const UPPER_E = 0x45;

export const MAX_FAST_SEGMENTS = 32;

export const SEG_STARTS = new Int32Array(MAX_FAST_SEGMENTS);
export const SEG_ENDS = new Int32Array(MAX_FAST_SEGMENTS);

const FAST_SEG_LUT = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if (c === SLASH) {
    FAST_SEG_LUT[c] = 3;
  } else if (c >= 0x41 && c <= 0x5a) {
    FAST_SEG_LUT[c] = 2;
  } else if (
    c < 33 ||
    c === 127 ||
    c === PERCENT ||
    c === DOT ||
    c === 0x3f ||
    c === 0x40 ||
    (c >= 0x5b && c <= 0x60 && c !== 0x5f) ||
    c >= 0x7b
  ) {
    FAST_SEG_LUT[c] = 0;
  } else {
    FAST_SEG_LUT[c] = 1;
  }
}

export function classifyAndSplit(path: string, caseSensitive: boolean): number {
  const len = path.length;
  if (len === 0 || path.charCodeAt(0) !== SLASH) return 0;
  if (len === 1) return 1;
  if (path.charCodeAt(len - 1) === SLASH) return 0;

  let segCount = 0;
  let segStart = 1;
  let cls = 1;

  for (let i = 1; i < len; i++) {
    const c = path.charCodeAt(i);
    if (c > 127) return 0;
    const kind = FAST_SEG_LUT[c] ?? 0;
    if (kind === 1) continue;
    if (kind === 3) {
      if (i === segStart || segCount >= MAX_FAST_SEGMENTS) return 0;
      SEG_STARTS[segCount] = segStart;
      SEG_ENDS[segCount++] = i;
      segStart = i + 1;
      continue;
    }
    if (kind === 2) {
      if (!caseSensitive) cls = 2;
      continue;
    }
    return 0;
  }

  if (segCount >= MAX_FAST_SEGMENTS) return 0;
  SEG_STARTS[segCount] = segStart;
  SEG_ENDS[segCount++] = len;
  return (segCount << 2) | cls;
}

export function splitCanonicalSegments(path: string): number {
  const len = path.length;
  if (len <= 1) return len === 1 && path.charCodeAt(0) === SLASH ? 0 : -1;
  let segCount = 0;
  let segStart = 1;
  while (segStart < len) {
    if (segCount >= MAX_FAST_SEGMENTS) return -1;
    const slash = path.indexOf('/', segStart);
    if (slash === -1) {
      SEG_STARTS[segCount] = segStart;
      SEG_ENDS[segCount++] = len;
      return segCount;
    }
    if (slash === segStart) return -1;
    SEG_STARTS[segCount] = segStart;
    SEG_ENDS[segCount++] = slash;
    segStart = slash + 1;
  }
  return -1;
}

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
      if (h1 === HEX_TWO && (h2 === LOWER_E || h2 === UPPER_E)) {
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
      const h2 = path.charCodeAt(i + 2);
      if (
        (h1 === 0x30 && h2 === 0x30) ||
        (h1 === 0x63 && (h2 === 0x30 || h2 === 0x31)) ||
        (h1 === 0x35 && (h2 === 0x63 || h2 === 0x43))
      )
        return true;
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

let memoTarget: string | undefined = undefined;
let memoCaseSensitive = false;
let memoStrict = false;
let memoResult: CanonicalPathResult = { rejected: false, path: '/', valuePath: '/' };

export function safeDecodeSegmentAlias(seg: string): string | undefined {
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

export function uriAliasFor(value: string, caseSensitive: boolean): string | undefined {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 0x7f) {
      const encoded = encodeURI(value);
      return caseSensitive ? encoded : encoded.toLowerCase();
    }
  }
  if (!value.includes('%')) return undefined;
  const segs = value.split('/');
  let changed = false;
  for (let i = 0; i < segs.length; i++) {
    const d = safeDecodeSegmentAlias(segs[i]!);
    if (d !== undefined) {
      segs[i] = caseSensitive ? d : d.toLowerCase();
      changed = true;
    }
  }
  return changed ? segs.join('/') : undefined;
}

export function canonicalizePath(
  rawTarget: string,
  caseSensitive: boolean,
  strict: boolean
): CanonicalPathResult {
  if (rawTarget === memoTarget && caseSensitive === memoCaseSensitive && strict === memoStrict) {
    return memoResult;
  }

  let result: CanonicalPathResult;
  if ((classifyAndSplit(rawTarget, caseSensitive) & 3) === 1) {
    result = { rejected: false, path: rawTarget, valuePath: rawTarget };
  } else {
    const queryIdx = rawTarget.indexOf('?');
    const path = queryIdx === -1 ? rawTarget : rawTarget.slice(0, queryIdx);

    const caseStable = caseSensitive || isProvablyLowerAscii(path);
    const canonicalPath = caseStable
      ? collapseAndStrip(path, strict)
      : collapseAndStrip(path.toLowerCase(), strict);

    result = hasDotSegment(path)
      ? { rejected: true, path, valuePath: path }
      : {
          rejected: false,
          path: canonicalPath,
          valuePath: caseStable ? canonicalPath : collapseAndStrip(path, strict),
        };
  }

  memoTarget = rawTarget;
  memoCaseSensitive = caseSensitive;
  memoStrict = strict;
  memoResult = result;
  return result;
}
