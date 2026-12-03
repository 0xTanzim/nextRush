/**
 * @nextrush/router - Route Matching Engine
 *
 * The segment-trie lookup logic extracted from the `Router` class (T014,
 * design.md D1). These are standalone pure functions taking the trie root and
 * other needed state as explicit parameters — not methods — so the matching
 * engine has no implicit dependency on broader `Router` instance state beyond
 * what's passed in. `Router` becomes a thin delegating shell around these.
 *
 * @packageDocumentation
 * @internal
 */

import type { HttpMethod } from '@nextrush/types';
import type { HandlerEntry, TrieNode } from './segment-trie';
import { matchNodeIndexedPooled, type WalkPool } from './walk-pool';

export type { WalkFrame, WalkPool } from './walk-pool';
export { createWalkPool } from './walk-pool';

/**
 * Percent-decode an extracted param/wildcard value when `decode` is enabled.
 * Fast-paths values with no `%`, and falls back to the raw value on malformed
 * encoding (decodeURIComponent throws a URIError) so a bad request never crashes
 * routing.
 */
export function decodeParam(value: string, decode: boolean): string {
  if (!decode || !value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Return the path segment starting at `start`, up to the next `/` (or end).
 * Scalar — no tuple array (the walkers track the next position themselves).
 * Used by the {@link findNode} allowed-methods walk, which scans segments off the
 * already-folded lookup path; the match walk binds values instead, so it slices
 * its segments out of the path it is walking (see `matchNodeIndexed`).
 */
export function segmentAt(path: string, start: number): string {
  const slashPos = path.indexOf('/', start);
  return slashPos === -1 ? path.slice(start) : path.slice(start, slashPos);
}

/**
 * True only when `path.toLowerCase()` is provably a no-op: every character is
 * ASCII (`<= 0x7F`) and none is an ASCII uppercase letter (`A`–`Z`). Any
 * non-ASCII byte is treated as UNCERTAIN (it could be uppercase like `Ü`), so
 * this returns `false` and the caller folds — never skipping unicode case
 * folding (design.md D3). This lets `normalizePathForMatch` skip the
 * `toLowerCase()` allocation for the overwhelmingly common all-lowercase-ASCII
 * request path while staying byte-identical to always folding.
 */
export function isProvablyLowerAscii(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if ((c >= 0x41 && c <= 0x5a) || c > 0x7f) return false;
  }
  return true;
}

/**
 * Fold one path segment into the key its trie lookup uses, or return it
 * unchanged when no folding is in play.
 *
 * Folding per segment — rather than folding the whole path once and indexing the
 * result — is what keeps a bound value and its position in agreement: the walk
 * slices every segment out of the case-preserved path (so a value is always the
 * text the client wrote), folding only the copy it hands to the child map. The
 * two never have to be reconciled by offset, so a fold that changes a
 * character's length (U+0130 lowercases to two code points) cannot shift a later
 * value.
 *
 * Per-segment folding is also what registration does (`parseSegments` folds each
 * static segment on its own), so the key built here is byte-identical to the key
 * it is looked up against.
 *
 * The `isProvablyLowerAscii` guard keeps the allocation off the common
 * already-lowercase segment.
 */
export function foldSegment(segment: string, foldSegments: boolean): string {
  if (!foldSegments || isProvablyLowerAscii(segment)) return segment;
  return segment.toLowerCase();
}

/**
 * Structural match-time normalization WITHOUT case folding: collapse repeated
 * slashes and strip a single trailing slash (unless `strict`). Split out of
 * {@link normalizePathForMatch} so the case-fold decision and the structural
 * pass are separable — `matchRoute` reuses this to build the original-case path
 * only when a fold actually happened (HP-12), rather than running the full
 * normalize twice.
 */
export function collapseAndStrip(path: string, strict: boolean): string {
  let normalized = path;

  // Fast-path: skip the regex when there are no double slashes (99%+ of requests).
  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }

  // Non-strict mode treats a trailing slash as insignificant; strict keeps it.
  if (!strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

/**
 * Normalize a request path for segment-trie matching: fold case (unless
 * `caseSensitive`), collapse repeated slashes, and strip a single trailing
 * slash (unless `strict`). This is the one definition of the match-time
 * normalization rules, shared by `matchRoute` (in `match-route.ts`) and
 * {@link findAllowedMethods}.
 *
 * The `toLowerCase()` call is skipped when the path is provably case-stable
 * ({@link isProvablyLowerAscii}) — byte-identical to always folding, but with
 * no throwaway string on the common all-lowercase-ASCII path (HP-12 / D3).
 *
 * Query-string removal is intentionally NOT done here — it is caller-specific:
 * `matchRoute` strips the query before calling, while `findAllowedMethods`
 * receives an already query-free `ctx.path`. Pass `caseSensitive: true` to
 * normalize while preserving case (used by `matchRoute` to build the
 * original-case path from which param values are extracted).
 *
 * NOTE: registration-time normalization (`Router.normalizePath`) is a separate
 * concern — it joins the router prefix, guarantees a leading slash, and never
 * folds case — so it deliberately does not share this helper.
 */
export function normalizePathForMatch(
  path: string,
  caseSensitive: boolean,
  strict: boolean
): string {
  const folded = caseSensitive || isProvablyLowerAscii(path) ? path : path.toLowerCase();
  return collapseAndStrip(folded, strict);
}

/**
 * One node in the iterative walk's explicit stack — see the full doc comment
 * on {@link WalkFrame} in `walk-pool.ts` (re-exported here for callers that
 * only import from `matching.ts`).
 */

/**
 * Iterative, index-based segment-trie match (HP-11 / HP-13, design.md D4).
 *
 * Walks the trie with an EXPLICIT stack instead of recursion, so a pathological
 * segment count cannot overflow the call stack (DoS safety) — behavior is
 * otherwise byte-identical to the former recursive matcher: precedence is
 * static > param > wildcard at each node, a partially-matching branch backtracks
 * cleanly, and the first accepted terminal wins.
 *
 * Param/wildcard bindings are DEFERRED onto the caller-owned `bindNames` /
 * `bindValues` stacks and popped on backtrack, so params are materialized ONCE
 * on the accepted terminal by the caller (no eager bind + backtrack
 * `Reflect.deleteProperty`, and no `Object.keys` post-loop — the caller reads
 * the bind count). `decode` runs strictly on the already-split segment/remainder
 * (design.md D9), so an encoded slash/dot decodes into the value only and can
 * never create new path segments.
 *
 * `path` is the case-preserved (`valuePath`) form of the request, so every
 * segment sliced here is the text the client wrote and binds directly as the
 * value. When `foldSegments` is set, the copy handed to the child map is folded
 * per segment instead (`foldSegment`) — matching stays case-insensitive without
 * ever having to locate a value inside a second, differently-folded string.
 */
export function matchNodeIndexed(
  root: TrieNode,
  path: string,
  startPos: number,
  bindNames: string[],
  bindValues: string[],
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  pool?: WalkPool,
  segCount = -1
): HandlerEntry | null {
  return matchNodeIndexedPooled(
    root,
    path,
    startPos,
    bindNames,
    bindValues,
    method,
    decode,
    foldSegments,
    pool,
    segCount
  );
}
