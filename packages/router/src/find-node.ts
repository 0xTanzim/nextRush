import type { HttpMethod } from '@nextrush/types';
import { collapseAndStrip, decodeParam, normalizePathForMatch, segmentAt } from './matching';
import type { TrieNode } from './segment-trie';

function walkFind(
  root: TrieNode,
  path: string,
  startPos: number,
  decode: boolean,
  valuePath: string | undefined,
  visit: (node: TrieNode) => boolean
): void {
  const stack: { node: TrieNode; pos: number; terminal: boolean }[] = [
    { node: root, pos: startPos, terminal: false },
  ];
  while (stack.length > 0) {
    const { node, pos, terminal } = stack.pop()!;
    if (terminal || pos >= path.length) {
      if (visit(node)) return;
      continue;
    }
    const seg = segmentAt(path, pos);
    if (seg === '') {
      if (visit(node)) return;
      continue;
    }
    const segEnd = pos + seg.length;
    const nextPos = segEnd < path.length ? segEnd + 1 : path.length;
    if (node.wildcardChild !== undefined) {
      stack.push({ node: node.wildcardChild, pos: -1, terminal: true });
    }
    if (node.paramChild !== undefined) {
      stack.push({ node: node.paramChild, pos: nextPos, terminal: false });
    }
    const constrained = node.constrainedParamChildren;
    if (constrained !== undefined) {
      const valueSeg = valuePath !== undefined ? segmentAt(valuePath, pos) : seg;
      const decoded = decodeParam(valueSeg, decode);
      for (let i = constrained.length - 1; i >= 0; i--) {
        const child = constrained[i]!;
        if (child.constraintValidator !== undefined && !child.constraintValidator(decoded)) {
          continue;
        }
        stack.push({ node: child, pos: nextPos, terminal: false });
      }
    }
    const staticChild = node.children.get(seg);
    if (staticChild !== undefined) {
      stack.push({ node: staticChild, pos: nextPos, terminal: false });
    }
  }
}

export function findNode(
  root: TrieNode,
  path: string,
  startPos: number,
  decode = true,
  valuePath?: string
): TrieNode | null {
  let found: TrieNode | null = null;
  walkFind(root, path, startPos, decode, valuePath, (node) => {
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

export function findAllowedRouteInfo(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean,
  decode = true
): AllowedRouteInfo {
  const normalized = normalizePathForMatch(path, caseSensitive, strict);
  const collapsed = collapseAndStrip(path, strict);
  const valuePath = collapsed.length === normalized.length ? collapsed : undefined;

  if (
    root.paramChild === undefined &&
    root.constrainedParamChildren === undefined &&
    root.wildcardChild === undefined
  ) {
    const slashIdx = normalized.indexOf('/', 1);
    const firstSeg = slashIdx === -1 ? normalized.slice(1) : normalized.slice(1, slashIdx);
    if (firstSeg === '') {
      return {
        allowed: Array.from(root.handlers.keys()),
        acceptQuery: root.handlers.get('QUERY')?.metadata?.acceptQuery,
      };
    }
    if (!root.children.has(firstSeg)) return EMPTY_ALLOWED_INFO;
  }

  const allowed: HttpMethod[] = [];
  const seen = new Set<HttpMethod>();
  let acceptQuery: readonly string[] | undefined;
  const collect = (node: TrieNode): void => {
    for (const method of node.handlers.keys()) {
      if (!seen.has(method)) {
        seen.add(method);
        allowed.push(method);
      }
    }
    acceptQuery ??= node.handlers.get('QUERY')?.metadata?.acceptQuery;
  };
  walkFind(root, normalized, 1, decode, valuePath, (node) => {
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
