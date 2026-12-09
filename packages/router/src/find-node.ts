import type { HttpMethod } from '@nextrush/types';
import { normalizePathForMatch, segmentAt } from './matching';
import type { TrieNode } from './segment-trie';

interface FindFrame {
  node: TrieNode;
  pos: number;
  stage: 0 | 1 | 2;
  next: number;
}

export function findNode(root: TrieNode, path: string, startPos: number): TrieNode | null {
  const stack: FindFrame[] = [{ node: root, pos: startPos, stage: 0, next: 0 }];

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) break;

    if (frame.stage === 0) {
      const seg = frame.pos < path.length ? segmentAt(path, frame.pos) : '';
      if (seg === '') return frame.node;
      const segEnd = frame.pos + seg.length;
      frame.next = segEnd < path.length ? segEnd + 1 : path.length;
      frame.stage = 1;
      const staticChild = frame.node.children.get(seg);
      if (staticChild) {
        stack.push({ node: staticChild, pos: frame.next, stage: 0, next: 0 });
      }
      continue;
    }

    if (frame.stage === 1) {
      frame.stage = 2;
      if (frame.node.paramChild) {
        stack.push({ node: frame.node.paramChild, pos: frame.next, stage: 0, next: 0 });
      }
      continue;
    }

    if (frame.node.wildcardChild) {
      return frame.node.wildcardChild;
    }
    stack.pop();
  }

  return null;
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
  strict: boolean
): AllowedRouteInfo {
  const normalized = normalizePathForMatch(path, caseSensitive, strict);

  if (root.paramChild === undefined && root.wildcardChild === undefined) {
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

  const node = findNode(root, normalized, 1);
  if (!node || node.handlers.size === 0) return EMPTY_ALLOWED_INFO;

  return {
    allowed: Array.from(node.handlers.keys()),
    acceptQuery: node.handlers.get('QUERY')?.metadata?.acceptQuery,
  };
}

export function findAllowedMethods(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean
): HttpMethod[] {
  return findAllowedRouteInfo(path, root, caseSensitive, strict).allowed;
}
