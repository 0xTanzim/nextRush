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

export function findAllowedMethods(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean
): HttpMethod[] {
  const normalized = normalizePathForMatch(path, caseSensitive, strict);

  if (root.paramChild === undefined && root.wildcardChild === undefined) {
    const slashIdx = normalized.indexOf('/', 1);
    const firstSeg = slashIdx === -1 ? normalized.slice(1) : normalized.slice(1, slashIdx);
    if (firstSeg === '') {
      return Array.from(root.handlers.keys());
    }
    if (!root.children.has(firstSeg)) return [];
  }

  const node = findNode(root, normalized, 1);
  if (!node || node.handlers.size === 0) return [];

  return Array.from(node.handlers.keys());
}
