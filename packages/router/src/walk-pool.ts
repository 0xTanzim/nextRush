/**
 * @nextrush/router - Reused walk-frame pool (F-02, `reduce-router-match-allocations`)
 *
 * Split out of `matching.ts` once the pool implementation pushed it over the
 * 300-line file cap — same reasoning `match-route.ts`'s own extraction used.
 * Holds the pooled scratch structure and its indexed-cursor variant of the
 * tree walk; `matching.ts`'s `matchNodeIndexed` delegates here when a pool is
 * supplied and keeps its own fresh-allocation behavior otherwise.
 *
 * @packageDocumentation
 * @internal
 */

import type { HttpMethod } from '@nextrush/types';
import type { HandlerEntry, TrieNode } from './segment-trie';
import { decodeParam, foldSegment } from './matching';

/**
 * One node in the iterative walk's explicit stack. `stage` is a small state
 * machine (0 = extract + try static, 1 = try param, 2 = try wildcard/backtrack)
 * so a single frame can be revisited on backtrack without recursion. `bound`
 * records whether this frame pushed a deferred param binding, so backtracking
 * can pop it without an object-property delete.
 */
export interface WalkFrame {
  node: TrieNode;
  pos: number;
  stage: 0 | 1 | 2;
  seg: string;
  next: number;
  bound: boolean;
}

/**
 * Per-router-instance reused scratch space for the tree walk — the
 * `WalkFrame[]` stack and the `bindNames`/`bindValues` binding arrays,
 * pre-sized to the deepest currently registered route
 * (`RegistrationState.maxDepth`) instead of allocated fresh on every
 * `matchNodeIndexed` call.
 *
 * Safe under the router's synchronous-walk invariant only: a request path
 * can never make the walk descend past `maxDepth` (a mismatched segment
 * backtracks — the depth cursor decrements — rather than growing past the
 * pool), and the walk never awaits mid-frame, so no two in-flight matches on
 * the same router instance can observe each other's frames. See the
 * `router` capability's "Reused internal walk state is never shared across
 * concurrent in-flight matches" requirement.
 */
export interface WalkPool {
  frames: WalkFrame[];
  bindNames: string[];
  bindValues: string[];
}

/**
 * Build a `WalkPool` sized to hold `maxDepth` matched segments. The walk's
 * frame at index 0 always represents the trie ROOT itself (mirroring the
 * unpooled walk's `stack[0] = { node: root, ... }`), so a route with
 * `maxDepth` segments needs `maxDepth + 1` frames — one for the root plus one
 * per descended segment. Called once when a router's `maxDepth` grows
 * (registration time), never per-request.
 */
function makeFrame(node: TrieNode, pos: number): WalkFrame {
  return { node, pos, stage: 0, seg: '', next: 0, bound: false };
}

function resetFrame(f: WalkFrame, node: TrieNode, pos: number): void {
  f.node = node;
  f.pos = pos;
  f.stage = 0;
  f.seg = '';
  f.next = 0;
  f.bound = false;
}

export function createWalkPool(maxDepth: number): WalkPool {
  const frames: WalkFrame[] = [];
  for (let i = 0; i < maxDepth + 1; i++) {
    frames.push(makeFrame(undefined as unknown as TrieNode, 0));
  }
  return { frames, bindNames: [], bindValues: [] };
}

export function matchNodeIndexedPooled(
  root: TrieNode,
  path: string,
  startPos: number,
  bindNames: string[],
  bindValues: string[],
  method: HttpMethod,
  decode: boolean,
  foldSegments: boolean,
  pool?: WalkPool
): HandlerEntry | null {
  const allowGrow = pool === undefined;
  const frames: WalkFrame[] = pool !== undefined ? pool.frames : [makeFrame(root, startPos)];
  let depth = 0;
  const first = frames[0];
  if (first === undefined) return null;
  resetFrame(first, root, startPos);

  while (depth >= 0) {
    const frame = frames[depth];
    if (frame === undefined) break;

    if (frame.stage === 0) {
      if (frame.pos >= path.length) {
        const handler = frame.node.handlers.get(method);
        if (handler) return handler;
        depth--;
        continue;
      }
      const slashPos = path.indexOf('/', frame.pos);
      if (slashPos === -1) {
        frame.seg = path.slice(frame.pos);
        frame.next = path.length;
      } else {
        frame.seg = path.slice(frame.pos, slashPos);
        frame.next = slashPos + 1;
      }
      if (frame.seg === '') {
        const handler = frame.node.handlers.get(method);
        if (handler) return handler;
        depth--;
        continue;
      }
      frame.stage = 1;
      const staticChild = frame.node.children.get(foldSegment(frame.seg, foldSegments));
      if (staticChild) {
        depth++;
        const next = frames[depth];
        if (next === undefined) {
          if (!allowGrow) {
            depth--;
            continue;
          }
          frames.push(makeFrame(staticChild, frame.next));
        } else {
          resetFrame(next, staticChild, frame.next);
        }
      }
      continue;
    }

    if (frame.stage === 1) {
      frame.stage = 2;
      const paramChild = frame.node.paramChild;
      if (paramChild) {
        const paramName = paramChild.paramName;
        if (paramName === undefined) return null;
        const value = decodeParam(frame.seg, decode);
        bindNames.push(paramName);
        bindValues.push(value);
        frame.bound = true;
        depth++;
        const next = frames[depth];
        if (next === undefined) {
          if (!allowGrow) {
            bindNames.pop();
            bindValues.pop();
            frame.bound = false;
            depth--;
            continue;
          }
          frames.push(makeFrame(paramChild, frame.next));
        } else {
          resetFrame(next, paramChild, frame.next);
        }
      }
      continue;
    }

    if (frame.bound) {
      bindNames.pop();
      bindValues.pop();
      frame.bound = false;
    }
    const wildcardChild = frame.node.wildcardChild;
    if (wildcardChild) {
      bindNames.push('*');
      bindValues.push(decodeParam(path.slice(frame.pos), decode));
      const handler = wildcardChild.handlers.get(method);
      if (handler) return handler;
      bindNames.pop();
      bindValues.pop();
    }
    depth--;
  }

  return null;
}
