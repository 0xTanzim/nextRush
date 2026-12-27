import type { HttpMethod } from '@nextrush/types';
import { hasDotSegment } from './canonicalize';
import { collapseAndStrip, decodeParam, isProvablyLowerAscii, mayHaveDotSegment, segmentAt } from './matching';
import type { TrieNode } from './segment-trie';
import { comparePrecedenceKeys, precedenceOf, type PrecedenceKey } from './walk-pool';

interface WalkEntry {
  node: TrieNode;
  pos: number;
  index: number;
  rank: number;
  parent: WalkEntry | null;
  terminal: boolean;
}

function walkFind(
  root: TrieNode,
  path: string,
  startPos: number,
  decode: boolean,
  valueSegs: readonly string[] | undefined,
  visit: (node: TrieNode, ranks: readonly number[]) => boolean
): void {
  const ranksOf = (entry: WalkEntry): number[] => {
    const ranks: number[] = [];
    let cur: WalkEntry = entry;
    while (cur.parent !== null) {
      ranks.push(cur.rank);
      cur = cur.parent;
    }
    ranks.reverse();
    return ranks;
  };
  const stack: WalkEntry[] = [{ node: root, pos: startPos, index: 0, rank: 0, parent: null, terminal: false }];
  while (stack.length > 0) {
    const entry = stack.pop()!;
    const { node, pos, index, terminal } = entry;
    if (terminal || pos >= path.length) {
      if (visit(node, ranksOf(entry))) return;
      continue;
    }
    const seg = segmentAt(path, pos);
    if (seg === '') {
      if (visit(node, ranksOf(entry))) return;
      continue;
    }
    const segEnd = pos + seg.length;
    const nextPos = segEnd < path.length ? segEnd + 1 : path.length;
    if (node.wildcardChild !== undefined) {
      stack.push({ node: node.wildcardChild, pos: -1, index: index + 1, rank: 3, parent: entry, terminal: true });
    }
    if (node.paramChild !== undefined) {
      stack.push({ node: node.paramChild, pos: nextPos, index: index + 1, rank: 2, parent: entry, terminal: false });
    }
    const constrained = node.constrainedParamChildren;
    if (constrained !== undefined) {
      const valueSeg = valueSegs?.[index] ?? seg;
      const decoded = decodeParam(valueSeg, decode);
      for (let i = constrained.length - 1; i >= 0; i--) {
        const child = constrained[i]!;
        if (child.constraintValidator !== undefined && !child.constraintValidator(decoded)) {
          continue;
        }
        stack.push({ node: child, pos: nextPos, index: index + 1, rank: 1, parent: entry, terminal: false });
      }
    }
    const staticChild = node.children.get(seg);
    if (staticChild !== undefined) {
      stack.push({ node: staticChild, pos: nextPos, index: index + 1, rank: 0, parent: entry, terminal: false });
    }
  }
}

export function findNode(
  root: TrieNode,
  path: string,
  startPos: number,
  decode = true,
  valueSegs?: readonly string[]
): TrieNode | null {
  let found: TrieNode | null = null;
  walkFind(root, path, startPos, decode, valueSegs, (node) => {
    found = node;
    return true;
  });
  return found;
}

export interface AllowedRouteInfo {
  readonly allowed: HttpMethod[];
  readonly acceptQuery: readonly string[] | undefined;
}

const EMPTY_ALLOWED_INFO: AllowedRouteInfo = { allowed: [], acceptQuery: undefined };

function splitNonEmptySegments(collapsed: string): string[] {
  if (collapsed === '/' || collapsed.length === 0) return [];
  const segs: string[] = [];
  let start = collapsed.charCodeAt(0) === 0x2f ? 1 : 0;
  const len = collapsed.length;
  while (start < len) {
    const slash = collapsed.indexOf('/', start);
    if (slash === -1) {
      segs.push(collapsed.slice(start));
      break;
    }
    if (slash > start) segs.push(collapsed.slice(start, slash));
    start = slash + 1;
  }
  return segs;
}

export function findAllowedRouteInfo(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean,
  decode = true
): AllowedRouteInfo {
  if (mayHaveDotSegment(path) && hasDotSegment(path)) return EMPTY_ALLOWED_INFO;
  const collapsed = collapseAndStrip(path, strict);
  const normalized =
    caseSensitive || isProvablyLowerAscii(collapsed) ? collapsed : collapsed.toLowerCase();

  if (
    root.paramChild === undefined &&
    root.constrainedParamChildren === undefined &&
    root.wildcardChild === undefined
  ) {
    const slashIdx = normalized.indexOf('/', 1);
    const firstSeg = slashIdx === -1 ? normalized.slice(1) : normalized.slice(1, slashIdx);
    if (firstSeg === '') {
      if (root.handlers.size === 0) return EMPTY_ALLOWED_INFO;
      const rootAllowed: HttpMethod[] = [];
      for (const method of root.handlers.keys()) rootAllowed.push(method);
      return {
        allowed: rootAllowed,
        acceptQuery: root.handlers.get('QUERY')?.metadata?.acceptQuery,
      };
    }
    if (!root.children.has(firstSeg)) return EMPTY_ALLOWED_INFO;
  }

  const valueSegs = splitNonEmptySegments(collapsed);
  const allowed: HttpMethod[] = [];
  const seen = new Set<HttpMethod>();
  let acceptQuery: readonly string[] | undefined;
  let bestAcceptKey: PrecedenceKey | null = null;
  const requestTrailing = normalized.length > 1 && normalized.endsWith('/');
  const collect = (node: TrieNode): void => {
    for (const [method, entry] of node.handlers) {
      if (
        strict &&
        entry.isWildcard !== true &&
        requestTrailing !== (entry.routePattern.length > 1 && entry.routePattern.endsWith('/'))
      ) {
        continue;
      }
      if (!seen.has(method)) {
        seen.add(method);
        allowed.push(method);
      }
    }
    const queryEntry = node.handlers.get('QUERY');
    const candidate = queryEntry?.metadata?.acceptQuery;
    if (candidate !== undefined) {
      const key = precedenceOf(queryEntry!);
      if (bestAcceptKey === null || comparePrecedenceKeys(key, bestAcceptKey) < 0) {
        bestAcceptKey = key;
        acceptQuery = candidate;
      }
    }
  };
  walkFind(root, normalized, 1, decode, valueSegs, (node) => {
    if (node.handlers.size > 0) collect(node);
    return false;
  });
  if (allowed.length === 0) return EMPTY_ALLOWED_INFO;
  return { allowed, acceptQuery };
}

export function findAllowedMethods(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean,
  decode = true
): HttpMethod[] {
  return findAllowedRouteInfo(path, root, caseSensitive, strict, decode).allowed;
}
