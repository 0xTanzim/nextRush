/**
 * @nextrush/router - Canonical Request Path
 *
 * The single normalization owner (RFC-029): every consumer that needs to know
 * "what path does the router treat this request as" — the router's own match,
 * a mounted-router prefix test, a CSRF exclude-path match, an adapter's
 * published `ctx.path` — calls {@link canonicalizePath} instead of hand-rolling
 * its own fold/collapse/strip, so there is exactly one definition of "the same
 * path" across the framework (SEC-02, SEC-09, SEC-15).
 *
 * @see docs/RFC/request-data/029-canonical-request-path.md
 * @packageDocumentation
 */

import { collapseAndStrip, isProvablyLowerAscii } from './matching';

/**
 * The two strings one canonicalization pass yields.
 *
 * A request path answers two different questions — "which route is this?" and
 * "what values did the client write?" — and folding case is only correct for
 * the first. Folding the second changes the data a handler acts on, so both
 * strings come from the same pass: a matching decision and a bound value can
 * never describe different requests.
 */
export interface CanonicalPaths {
  /**
   * The canonical path: query-stripped, dot-segment-free, case-folded (unless
   * `caseSensitive`), slash-collapsed, trailing-slash-stripped per `strict`.
   * This is the string matching and every path-policy decision use.
   */
  readonly path: string;
  /**
   * The same query-stripped, slash-collapsed, trailing-slash-stripped path with
   * the request's own casing preserved — the string parameter and wildcard
   * values are extracted from. The identical segment and separator structure as
   * {@link path}, so segment N of one is segment N of the other.
   *
   * It is the same string value as {@link path} whenever no folding occurred, so
   * the common all-lowercase request allocates no second path.
   */
  readonly valuePath: string;
}

/** Result of {@link canonicalizePath}. */
export interface CanonicalPathResult extends CanonicalPaths {
  /**
   * `true` when the path contains a `.`/`..` segment, in any percent-encoded
   * spelling of one. A dot segment is rejected outright (400), never resolved —
   * resolving it locally would diverge from how a front-end proxy already
   * resolved (or didn't resolve) the same segment before forwarding, reopening
   * the desync this RFC closes.
   */
  readonly rejected: boolean;
}

const DOT = 0x2e; // '.'
const SLASH = 0x2f; // '/'
const PERCENT = 0x25; // '%'
const HEX_TWO = 0x32; // '2'
const LOWER_E = 0x65; // 'e'
const UPPER_E = 0x45; // 'E'

/** Maximum segment depth handled by the stack-free 1-pass fast classifier. */
export const MAX_FAST_SEGMENTS = 32;

/**
 * Module-level scratch segment start/end offsets populated by
 * {@link classifyAndSplit}. Consumers MUST extract slice values synchronously
 * before yielding to user handlers (nested `app.fetch()` re-entrancy safe).
 * @internal
 */
export const SEG_STARTS = new Int32Array(MAX_FAST_SEGMENTS);
export const SEG_ENDS = new Int32Array(MAX_FAST_SEGMENTS);

/**
 * Guarded 1-pass ASCII path classifier and segment splitter returning packed Smi
 * `(segCount << 2) | cls`:
 * - `cls === 0`: must fall back to `canonicalizePath` (leading mismatch, `//`,
 *   trailing `/` on `len > 1`, `?`, `.`, `%`, `\`, control/non-ASCII `< 33` or
 *   `> 126`, bit-5 punctuation risk zone `@ [ ] ^ _ { | } ~ `` ` ``, or
 *   `>= 32` segments).
 * - `cls === 1`: exact path (all lowercase-safe ASCII, or `caseSensitive: true`).
 * - `cls === 2`: `!caseSensitive` printable-safe ASCII containing `[A-Z]`.
 * @internal
 */
export function classifyAndSplit(path: string, caseSensitive: boolean): number {
  const len = path.length;
  if (len === 0 || path.charCodeAt(0) !== SLASH) return 0;
  if (len === 1) return 1; // segCount = 0, cls = 1
  if (path.charCodeAt(len - 1) === SLASH) return 0;

  let segCount = 0;
  let segStart = 1;
  let cls = 1;

  for (let i = 1; i < len; i++) {
    const c = path.charCodeAt(i);
    if (c === SLASH) {
      if (i === segStart || segCount >= MAX_FAST_SEGMENTS) return 0;
      SEG_STARTS[segCount] = segStart;
      SEG_ENDS[segCount] = i;
      segCount += 1;
      segStart = i + 1;
      continue;
    }
    if (((c - 0x61) >>> 0) < 26 || ((c - 0x30) >>> 0) < 10 || c === 0x2d) {
      continue;
    }
    if (((c - 0x41) >>> 0) < 26) {
      if (!caseSensitive) cls = 2;
      continue;
    }
    // Block <33, >126, '%' (37), '.' (46), '?' (63), '@' (64),
    // '['..'`' (91..96 including '\\' and '_'), '{'..'~' (123..126).
    if (
      c < 33 ||
      c > 126 ||
      c === PERCENT ||
      c === DOT ||
      c === 0x3f ||
      c === 0x40 ||
      (c >= 0x5b && c <= 0x60) ||
      c >= 0x7b
    ) {
      return 0;
    }
  }

  if (segCount >= MAX_FAST_SEGMENTS) return 0;
  SEG_STARTS[segCount] = segStart;
  SEG_ENDS[segCount] = len;
  segCount += 1;
  return (segCount << 2) | cls;
}

/**
 * Populate {@link SEG_STARTS}/{@link SEG_ENDS} for an already-canonicalized path
 * (including non-ASCII Unicode or `%XX` segments) so slow-path canonical dispatch
 * still enters DOD lookup. Returns `-1` when segment bounds exceed capacity.
 * @internal
 */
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
      SEG_ENDS[segCount] = len;
      return segCount + 1;
    }
    if (slash === segStart) return -1;
    SEG_STARTS[segCount] = segStart;
    SEG_ENDS[segCount] = slash;
    segCount += 1;
    segStart = slash + 1;
  }
  return -1;
}

/** The longest spelling of a dot segment is `%2e%2e`; anything longer is content. */
const MAX_DOT_SEGMENT_LENGTH = 6;

/**
 * True when one component decodes to exactly one or two dots.
 *
 * `%2e`/`%2E` is the only escape decoded. `%2f`/`%5c` are deliberately left
 * alone: treating them as separators would invent a component boundary the
 * receiving stack never had, and a double-encoded `%252e` is the literal text
 * of a file name rather than a dot. Any other character means the component is
 * content, so the scan stops there.
 */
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
    if (
      code === PERCENT &&
      i + 3 <= end &&
      path.charCodeAt(i + 1) === HEX_TWO &&
      (path.charCodeAt(i + 2) === LOWER_E || path.charCodeAt(i + 2) === UPPER_E)
    ) {
      dots++;
      i += 3;
      continue;
    }
    return false;
  }

  return dots === 1 || dots === 2;
}

/**
 * True when `path` (already query-stripped) contains a `.` or `..` segment — a
 * component that decodes to exactly `.` or `..` between slash boundaries (or at
 * the start/end of the string). A single linear scan, no backtracking regex
 * (task 3.5): each character is visited at most once, so a pathological input
 * cannot degrade to worse than O(n).
 *
 * Every spelling is matched, not just the literal one. A client can write the
 * same component as `.`, `%2e`, `.%2e`, `%2e.` or `%2e%2e`, and a receiving
 * stack above the router may well decode one of them; matching only the literal
 * form would leave the rejection bypassable by re-spelling the path.
 *
 * A dot as filename content (`archive.tar.gz`, `..hidden.txt`) is NOT a dot
 * segment — only a component whose entire decoded text is `.` or `..` counts.
 */
export function hasDotSegment(path: string): boolean {
  const len = path.length;
  let segStart = 0;

  for (let i = 0; i <= len; i++) {
    const atBoundary = i === len || path.charCodeAt(i) === SLASH;
    if (!atBoundary) continue;

    const segLen = i - segStart;
    // A component that could decode to a dot segment starts with a dot or a
    // percent sign and is short; every other component costs one comparison.
    if (segLen !== 0 && segLen <= MAX_DOT_SEGMENT_LENGTH) {
      const first = path.charCodeAt(segStart);
      if ((first === DOT || first === PERCENT) && isDotComponent(path, segStart, i)) return true;
    }
    segStart = i + 1;
  }

  return false;
}

/**
 * Single-entry memo for {@link canonicalizePath}.
 *
 * Exists because a request falling through N prefix mounts asks for the
 * canonical form of the *same* path N times, once per mount — the O(mounts)
 * term that made a 10-module app spend most of its dispatch time deciding which
 * mount to enter. Each call also allocated its own result object, so the memo
 * removes an allocation as well as three string scans.
 *
 * Safe to share the result across callers: {@link CanonicalPathResult} declares
 * every field `readonly`, and no caller mutates it (verified across all three
 * call sites — the mount test, the router's own dispatch, and the adapter).
 * Keyed on all three inputs, so two routers with different `caseSensitive` or
 * `strict` options can never read each other's answer. A single entry means
 * interleaved requests simply miss rather than getting a wrong answer.
 *
 * This is a pure-function memo, not shared state: it cannot make
 * `canonicalizePath` return anything other than what recomputing would return.
 */
let memoTarget: string | undefined = undefined;
let memoCaseSensitive = false;
let memoStrict = false;
let memoResult: CanonicalPathResult = { rejected: false, path: '/', valuePath: '/' };

/**
 * Canonicalize a raw request target into the one path value every consumer
 * (router match, mount-prefix test, CSRF exclude match, published `ctx.path`)
 * treats as "this request's path" (RFC-029).
 *
 * Order: strip the query string, reject a dot segment before any further
 * normalization (a dot segment is a request-shape violation, not something to
 * fold case on first), then fold case (unless `caseSensitive`) and collapse
 * structure exactly as {@link import('./matching').normalizePathForMatch} does
 * — this function IS that normalization, extended with dot-segment rejection
 * and made a public, adapter-facing entry point.
 *
 * Callers receive both forms of the path ({@link CanonicalPaths}): `path` for
 * matching and path-policy decisions, `valuePath` for the values a handler is
 * given. A caller that publishes `ctx.path` publishes `path`; a caller that
 * matches supplies both, so the matcher never has to re-derive either.
 *
 * The most recent result is memoized; see the note above the memo fields for
 * why that is sound. Treat the returned object as immutable.
 *
 * @param rawTarget - The raw request target, may include a query string.
 * @param caseSensitive - Router case-sensitivity option.
 * @param strict - Router strict-trailing-slash option.
 */
/** Decode safe non-reserved `%XX` in a segment (preserving `.`, `..`, `/`, `\`). @internal */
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

/** Issue #82: derive primary encodeURI/decoded alias for a static segment or path. @internal */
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

    // One fold decision, at most two structural passes: when `path` is provably
    // case-stable the folded and preserved forms are the same string, so the value
    // path costs nothing — the common all-lowercase request allocates no second
    // path, which is what makes this affordable on every request.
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
