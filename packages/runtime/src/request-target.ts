export interface RequestTarget {
  readonly path: string;
  readonly search: string;
}

const SCHEME_SEPARATOR = '://';
const SLASH = 0x2f; // '/'
const QUERY_MARK = 0x3f; // '?'
const FRAGMENT_MARK = 0x23; // '#'

const AUTHORITY_LUT = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if (c === SLASH || c === QUERY_MARK || c === FRAGMENT_MARK) {
    AUTHORITY_LUT[c] = 1;
  } else if (c === 0x40 || c === 0x5b || c <= 0x20 || c === 0x5c || c === 0x7f || c === 0x3c || c === 0x3e) {
    AUTHORITY_LUT[c] = 2;
  }
}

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

export function parseTargetInto(rawUrl: string): number {
  const len = rawUrl.length;
  if (len === 1 && rawUrl.charCodeAt(0) === SLASH) {
    TARGET_SLOT.path = '/';
    TARGET_SLOT.url = '/';
    return -1;
  }
  if (rawUrl.charCodeAt(0) === SLASH && !rawUrl.includes('#', 1)) {
    const q = rawUrl.indexOf('?', 1);
    TARGET_SLOT.path = q === -1 ? rawUrl : rawUrl.slice(0, q);
    TARGET_SLOT.url = rawUrl;
    return q;
  }
  const c4 = len > 7 ? rawUrl.charCodeAt(4) : 0;
  const scanFrom =
    c4 === 0x3a && rawUrl.startsWith('http://')
      ? 7
      : c4 === 0x73 && rawUrl.startsWith('https://')
        ? 8
        : 0;
  if (scanFrom === 0) return parseTargetSlow(rawUrl);

  let validateAuthority = false;
  for (let i = scanFrom; i < len; i += 1) {
    const code = rawUrl.charCodeAt(i);
    if (code < 128) {
      const cls = AUTHORITY_LUT[code]!;
      if (cls !== 0) {
        if (cls === 2) validateAuthority = true;
        break;
      }
    }
  }
  if (validateAuthority) {
    try {
      const parsed = new URL(rawUrl);
      TARGET_SLOT.path = parsed.pathname || '/';
      TARGET_SLOT.url = `${TARGET_SLOT.path}${parsed.search}`;
      return parsed.search ? TARGET_SLOT.path.length : -1;
    } catch {
      TARGET_SLOT.path = '/';
      TARGET_SLOT.url = '/';
      return -1;
    }
  }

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
  return {
    path: TARGET_SLOT.path,
    search: qStart === -1 ? '' : TARGET_SLOT.url.slice(qStart),
  };
}

/** @internal Read target path+query without allocating a `{ path, search }` pair. */
export function getTargetUrl(url: string): string {
  parseTargetInto(url);
  return TARGET_SLOT.url;
}
