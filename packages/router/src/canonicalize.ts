import { encodeLiteralUriSpecials, hasDotSegment, safeDecodeSegment } from '@nextrush/http-codec/text';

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

const MAX_FAST_SEGMENTS = 32;

export const SEG_STARTS = new Int32Array(MAX_FAST_SEGMENTS);
export const SEG_ENDS = new Int32Array(MAX_FAST_SEGMENTS);

export interface ClassifySlot {
  path: string;
  packed: number;
  cs: boolean;
}

export const CLASSIFY_SLOT: ClassifySlot = { path: '', packed: 0, cs: false };

// 0 = slow path, 1 = clean lower/safe ASCII, 2 = ASCII uppercase, 3 = '/', 4 = '.' (safe only when not at segStart)
const FAST_SEG_LUT = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if (c === SLASH) {
    FAST_SEG_LUT[c] = 3;
  } else if (c === DOT) {
    FAST_SEG_LUT[c] = 4;
  } else if (c >= 0x41 && c <= 0x5a) {
    FAST_SEG_LUT[c] = 2;
  } else if (
    c < 33 ||
    c === 127 ||
    c === PERCENT ||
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

export function decodeParam(value: string, decode: boolean): string {
  if (!decode || !value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function isProvablyLowerAscii(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if ((c >= 0x41 && c <= 0x5a) || c > 0x7f) return false;
  }
  return true;
}

export function foldSegment(segment: string, foldSegments: boolean): string {
  if (!foldSegments || isProvablyLowerAscii(segment)) return segment;
  return segment.toLowerCase();
}

export function mayHaveDotSegment(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c === DOT || c === 0x5c || c === PERCENT || c === 0x00) return true;
  }
  return false;
}

export function collapseAndStrip(path: string, strict: boolean): string {
  let normalized = path;
  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }
  if (!strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function classifyAndSplit(path: string, caseSensitive: boolean): number {
  CLASSIFY_SLOT.path = '';
  const len = path.length;
  if (len === 0 || path.charCodeAt(0) !== SLASH) return 0;
  if (len === 1) {
    CLASSIFY_SLOT.path = path;
    CLASSIFY_SLOT.packed = 1;
    CLASSIFY_SLOT.cs = caseSensitive;
    return 1;
  }
  if (path.charCodeAt(len - 1) === SLASH) return 0;

  let segCount = 0;
  let segStart = 1;
  let cls = 1;

  for (let i = 1; i < len; i++) {
    const c = path.charCodeAt(i);
    if (c > 127) return 0;
    const kind = FAST_SEG_LUT[c]!;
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
    if (kind === 4) {
      // Leading dot in a segment may be "." or ".."; route to full dot-segment validator.
      if (i === segStart) return 0;
      continue;
    }
    return 0;
  }

  if (segCount >= MAX_FAST_SEGMENTS) return 0;
  SEG_STARTS[segCount] = segStart;
  SEG_ENDS[segCount++] = len;
  const packed = (segCount << 2) | cls;
  CLASSIFY_SLOT.path = path;
  CLASSIFY_SLOT.packed = packed;
  CLASSIFY_SLOT.cs = caseSensitive;
  return packed;
}

export function splitCanonicalSegments(path: string): number {
  CLASSIFY_SLOT.path = '';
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

export { hasDotSegment };

let memoTarget: string | undefined;
let memoCaseSensitive = false;
let memoStrict = false;
let memoResult: CanonicalPathResult = { rejected: false, path: '/', valuePath: '/' };

function needsLiteralUriEncode(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0x7f || code === 0x20) return true;
  }
  return false;
}

function uriDecodeAlias(value: string, caseSensitive: boolean): string | undefined {
  if (!value.includes('%')) return undefined;
  const segs = value.split('/');
  let changed = false;
  for (let i = 0; i < segs.length; i++) {
    const d = safeDecodeSegment(segs[i]!);
    if (d !== undefined) {
      segs[i] = caseSensitive ? d : d.toLowerCase();
      changed = true;
    }
  }
  return changed ? segs.join('/') : undefined;
}

export function forEachUriAlias(
  value: string,
  caseSensitive: boolean,
  onAlias: (alias: string) => void
): void {
  let encoded: string | undefined;
  if (needsLiteralUriEncode(value)) {
    const raw = encodeLiteralUriSpecials(value);
    const next = caseSensitive ? raw : raw.toLowerCase();
    if (next !== value) {
      encoded = next;
      onAlias(next);
    }
  }
  const decoded = uriDecodeAlias(value, caseSensitive);
  if (decoded !== undefined && decoded !== value && decoded !== encoded) {
    onAlias(decoded);
  }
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
