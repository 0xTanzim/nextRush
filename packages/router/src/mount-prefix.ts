/**
 * @nextrush/router - Mount Prefix Matcher & Single-Entry Memo
 *
 * Extracted from `Router` so mount-boundary canonicalization and prefix memoization
 * stay decoupled from the public `Router` facade.
 *
 * @packageDocumentation
 * @internal
 */

import { canonicalizePath, uriAliasFor } from './canonicalize';

const SLASH_CHAR_CODE = 0x2f;

export type PrefixMountMemo = [
  raw: string | undefined,
  canonical: string,
  alias: string | undefined,
  separators: number,
];

export function createPrefixMountMemo(): PrefixMountMemo {
  return [undefined, '', undefined, 0];
}

function matchesSegmentPrefix(path: string, prefix: string): boolean {
  return (
    path.startsWith(prefix) &&
    (prefix.length >= path.length || path.charCodeAt(prefix.length) === SLASH_CHAR_CODE)
  );
}

function countSeparators(path: string): number {
  let count = 0;
  for (let i = 0; i < path.length; i++) {
    if (path.charCodeAt(i) === SLASH_CHAR_CODE) count += 1;
  }
  return count;
}

function remainderAfterSeparators(path: string, separators: number): string | undefined {
  let idx = -1;
  for (let n = 0; n <= separators; n++) {
    idx = path.indexOf('/', idx + 1);
    if (idx === -1) return undefined;
  }
  return path.slice(idx);
}

/**
 * Test whether `path` falls under `prefix` using the router's exact canonicalization
 * options and return the case-preserved remainder past `prefix`.
 *
 * @internal
 */
export function resolveRouterMountPrefix(
  memo: PrefixMountMemo,
  path: string,
  prefix: string,
  caseSensitive: boolean,
  strict: boolean
): string | undefined {
  const canonical = canonicalizePath(path, caseSensitive, strict);
  if (canonical.rejected) return undefined;

  let canonicalPrefix: string;
  let aliasPrefix: string | undefined;
  let prefixSeparators: number;

  if (memo[0] === prefix) {
    canonicalPrefix = memo[1];
    aliasPrefix = memo[2];
    prefixSeparators = memo[3];
  } else {
    canonicalPrefix = canonicalizePath(prefix, caseSensitive, strict).path;
    aliasPrefix = uriAliasFor(canonicalPrefix, caseSensitive);
    prefixSeparators = countSeparators(canonicalPrefix);
    memo[0] = prefix;
    memo[1] = canonicalPrefix;
    memo[2] = aliasPrefix;
    memo[3] = prefixSeparators;
  }

  const prefixMatched =
    matchesSegmentPrefix(canonical.path, canonicalPrefix) ||
    (aliasPrefix !== undefined && matchesSegmentPrefix(canonical.path, aliasPrefix));

  if (!prefixMatched) return undefined;

  const remainder = remainderAfterSeparators(canonical.valuePath, prefixSeparators);
  return remainder === undefined || remainder === '' ? '/' : remainder;
}
