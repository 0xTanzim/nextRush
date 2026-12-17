import { canonicalizePath, forEachUriAlias } from './canonicalize';

const SLASH_CHAR_CODE = 0x2f;

export type PrefixMountMemo = [
  raw: string | undefined,
  canonical: string,
  aliases: readonly string[] | undefined,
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
  let aliasPrefixes: readonly string[] | undefined;
  let prefixSeparators: number;

  if (memo[0] === prefix) {
    canonicalPrefix = memo[1];
    aliasPrefixes = memo[2];
    prefixSeparators = memo[3];
  } else {
    canonicalPrefix = canonicalizePath(prefix, caseSensitive, strict).path;
    const aliases: string[] = [];
    forEachUriAlias(canonicalPrefix, caseSensitive, (alias) => {
      aliases.push(alias);
    });
    aliasPrefixes = aliases.length === 0 ? undefined : aliases;
    prefixSeparators = countSeparators(canonicalPrefix);
    memo[0] = prefix;
    memo[1] = canonicalPrefix;
    memo[2] = aliasPrefixes;
    memo[3] = prefixSeparators;
  }

  const prefixMatched =
    matchesSegmentPrefix(canonical.path, canonicalPrefix) ||
    (aliasPrefixes !== undefined &&
      aliasPrefixes.some((alias) => matchesSegmentPrefix(canonical.path, alias)));

  if (!prefixMatched) return undefined;

  const remainder = remainderAfterSeparators(canonical.valuePath, prefixSeparators);
  return remainder === undefined || remainder === '' ? '/' : remainder;
}
