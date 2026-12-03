/**
 * @nextrush/runtime - Request Target Derivation
 *
 * A context needs the path, the query offset, and `path + search`. `new URL()`
 * resolves dot segments (`.`, `..`, `%2e`) and re-encodes characters before
 * the router ever sees them. This single-pass scanner extracts path/url/query
 * offsets verbatim without constructing `URL`.
 *
 * @packageDocumentation
 */

/**
 * The path and query string of a request target, as they arrived.
 */
export interface RequestTarget {
  /**
   * Path portion, including a trailing slash and any dot segment; `/` when the
   * target carries no path at all.
   */
  readonly path: string;
  /** Query string including its leading `?`, or `''` when the target has none. */
  readonly search: string;
}

const SCHEME_SEPARATOR = '://';
const SLASH = 0x2f; // '/'
const QUERY_MARK = 0x3f; // '?'
const FRAGMENT_MARK = 0x23; // '#'

/**
 * Scratch target slot populated synchronously by {@link parseTargetInto}.
 * @internal
 */
export interface ParsedTargetSlot {
  path: string;
  url: string;
}

/** Module-level synchronous out-slot avoiding per-request wrapper allocations. */
export const TARGET_SLOT: ParsedTargetSlot = { path: '/', url: '/' };

function parseTargetSlow(rawUrl: string): number {
  const length = rawUrl.length;
  let scanFrom = 0;
  const schemeEnd = rawUrl.indexOf(SCHEME_SEPARATOR);
  if (schemeEnd !== -1) scanFrom = schemeEnd + 3;

  let pathStart = -1;
  let queryMark = -1;
  let fragmentMark = -1;

  for (let i = scanFrom; i < length; i++) {
    const code = rawUrl.charCodeAt(i);
    if (code === SLASH) {
      if (pathStart === -1 && queryMark === -1 && fragmentMark === -1) {
        pathStart = i;
      }
    } else if (code === QUERY_MARK) {
      if (queryMark === -1) queryMark = i;
    } else if (code === FRAGMENT_MARK) {
      fragmentMark = i;
      break;
    }
  }

  if (pathStart === -1) {
    TARGET_SLOT.path = '/';
    if (queryMark !== -1) {
      const queryEnd = fragmentMark === -1 ? length : fragmentMark;
      TARGET_SLOT.url = `/${rawUrl.slice(queryMark, queryEnd)}`;
      return 1;
    }
    TARGET_SLOT.url = '/';
    return -1;
  }

  const endLimit = fragmentMark === -1 ? length : fragmentMark;
  if (queryMark === -1) {
    const path =
      pathStart === endLimit - 1
        ? '/'
        : pathStart === 0 && fragmentMark === -1
          ? rawUrl
          : rawUrl.slice(pathStart, endLimit);
    TARGET_SLOT.path = path;
    TARGET_SLOT.url = path;
    return -1;
  }

  TARGET_SLOT.path = rawUrl.slice(pathStart, queryMark);
  TARGET_SLOT.url = pathStart === 0 && fragmentMark === -1 ? rawUrl : rawUrl.slice(pathStart, endLimit);
  return queryMark - pathStart;
}

/**
 * Single-pass URL scanner populating {@link TARGET_SLOT} (`path`, `url`) and
 * returning the Smi `?` index inside `TARGET_SLOT.url` (or `-1` if absent).
 *
 * @internal
 */
export function parseTargetInto(rawUrl: string): number {
  const len = rawUrl.length;
  if (rawUrl.charCodeAt(0) === SLASH && !rawUrl.includes('#', 1)) {
    const q = rawUrl.indexOf('?', 1);
    if (q === -1) {
      TARGET_SLOT.path = rawUrl;
      TARGET_SLOT.url = rawUrl;
      return -1;
    }
    TARGET_SLOT.path = rawUrl.slice(0, q);
    TARGET_SLOT.url = rawUrl;
    return q;
  }
  const c4 = len > 7 ? rawUrl.charCodeAt(4) : 0;
  let scanFrom = 0;
  if (c4 === 0x3a && rawUrl.startsWith('http://')) scanFrom = 7;
  else if (c4 === 0x73 && rawUrl.startsWith('https://')) scanFrom = 8;
  else return parseTargetSlow(rawUrl);

  const pathStart = rawUrl.indexOf('/', scanFrom);
  if (pathStart === -1 || rawUrl.includes('#', scanFrom)) return parseTargetSlow(rawUrl);
  const q = rawUrl.indexOf('?', scanFrom);
  if (q === -1) {
    const p = pathStart === len - 1 ? '/' : rawUrl.slice(pathStart);
    TARGET_SLOT.path = p;
    TARGET_SLOT.url = p;
    return -1;
  }
  if (q < pathStart) return parseTargetSlow(rawUrl);
  TARGET_SLOT.path = rawUrl.slice(pathStart, q);
  TARGET_SLOT.url = rawUrl.slice(pathStart);
  return q - pathStart;
}

/**
 * Derive the path and query string of a request URL without constructing `URL`.
 */
export function requestTargetFromUrl(url: string): RequestTarget {
  const qStart = parseTargetInto(url);
  const path = TARGET_SLOT.path;
  if (qStart === -1) {
    return { path, search: '' };
  }
  return { path, search: TARGET_SLOT.url.slice(qStart) };
}

/** @internal Read target path+query without allocating a `{ path, search }` pair. */
export function getTargetUrl(url: string): string {
  parseTargetInto(url);
  return TARGET_SLOT.url;
}
