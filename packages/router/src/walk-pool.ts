import type { HttpMethod } from '@nextrush/types';
import { BIT_DEEP, BIT_WILDCARD, type HandlerEntry, type TrieNode } from './segment-trie';
import { decodeParam, foldSegment } from './matching';

export interface WalkFrame {
  node: TrieNode;
  pos: number;
  stage: 0 | 1 | 2 | 3;
  constrainedIdx: number;
  seg: string;
  next: number;
  bound: boolean;
}

export interface WalkPool {
  frames: WalkFrame[];
  bindNames: string[];
  bindValues: string[];
}

function makeFrame(node: TrieNode, pos: number): WalkFrame {
  return { node, pos, stage: 0, constrainedIdx: 0, seg: '', next: 0, bound: false };
}

function resetFrame(f: WalkFrame, node: TrieNode, pos: number): void {
  f.node = node;
  f.pos = pos;
  f.stage = 0;
  f.constrainedIdx = 0;
  f.seg = '';
  f.next = 0;
  f.bound = false;
}

export function createWalkPool(maxDepth: number): WalkPool {
  const frames: WalkFrame[] = [];
  for (let i = 0; i <= maxDepth; i++) frames.push(makeFrame(undefined as unknown as TrieNode, 0));
  return { frames, bindNames: [], bindValues: [] };
}

function getMethodEntry(node: TrieNode, method: HttpMethod): HandlerEntry | undefined {
  if (method === 'GET') return node.getEntry ?? node.handlers.get(method);
  if (method === 'POST') return node.postEntry ?? node.handlers.get(method);
  return node.handlers.get(method);
}

function stepFrame(
  frames: WalkFrame[],
  nextDepth: number,
  child: TrieNode,
  pos: number,
  allowGrow: boolean
): boolean {
  const existing = frames[nextDepth];
  if (existing !== undefined) {
    resetFrame(existing, child, pos);
    return true;
  }
  if (!allowGrow) return false;
  frames.push(makeFrame(child, pos));
  return true;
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
  pool?: WalkPool,
  segCount = -1
): HandlerEntry | null {
  const allowGrow = pool === undefined;
  const frames = pool !== undefined ? pool.frames : [makeFrame(root, startPos)];
  const first = frames[0];
  if (first === undefined) return null;
  resetFrame(first, root, startPos);

  let depth = 0;
  while (depth >= 0) {
    const frame = frames[depth]!;
    const node = frame.node;

    if (frame.stage < 3) {
      const rem = segCount - depth - 1;
      const remMask =
        segCount < 0 ? -1 : rem < 28 ? (1 << rem) | BIT_WILDCARD : BIT_WILDCARD | BIT_DEEP;

      if (frame.stage === 0) {
        let seg = '';
        if (frame.pos < path.length) {
          const slashPos = path.indexOf('/', frame.pos);
          if (slashPos === -1) {
            seg = path.slice(frame.pos);
            frame.next = path.length;
          } else {
            seg = path.slice(frame.pos, slashPos);
            frame.next = slashPos + 1;
          }
        }
        if (seg === '') {
          const handler = getMethodEntry(node, method);
          if (handler !== undefined) return handler;
          depth--;
          continue;
        }
        frame.seg = seg;
        frame.stage = 1;
        frame.constrainedIdx = 0;
        const staticChild = node.children.get(foldSegment(seg, foldSegments));
        if (
          staticChild !== undefined &&
          ((staticChild.depthMask ?? -1) & remMask) !== 0 &&
          stepFrame(frames, depth + 1, staticChild, frame.next, allowGrow)
        ) {
          depth++;
          continue;
        }
      }

      if (frame.stage === 1) {
        if (frame.bound) {
          bindNames.pop();
          bindValues.pop();
          frame.bound = false;
        }
        const constrained = node.constrainedParamChildren;
        if (constrained !== undefined && frame.constrainedIdx < constrained.length) {
          const decoded = decodeParam(frame.seg, decode);
          let stepped = false;
          while (frame.constrainedIdx < constrained.length) {
            const child = constrained[frame.constrainedIdx++]!;
            if (((child.depthMask ?? -1) & remMask) === 0) continue;
            if (child.constraintValidator !== undefined && !child.constraintValidator(decoded)) {
              continue;
            }
            const paramName = child.paramName;
            if (paramName === undefined) continue;
            bindNames.push(paramName);
            bindValues.push(decoded);
            if (stepFrame(frames, depth + 1, child, frame.next, allowGrow)) {
              frame.bound = true;
              depth++;
              stepped = true;
              break;
            }
            bindNames.pop();
            bindValues.pop();
          }
          if (stepped) continue;
        }
        frame.stage = 2;
      }

      if (frame.stage === 2) {
        if (frame.bound) {
          bindNames.pop();
          bindValues.pop();
          frame.bound = false;
        }
        frame.stage = 3;
        const paramChild = node.paramChild;
        if (paramChild !== undefined && ((paramChild.depthMask ?? -1) & remMask) !== 0) {
          const paramName = paramChild.paramName;
          if (paramName === undefined) return null;
          bindNames.push(paramName);
          bindValues.push(decodeParam(frame.seg, decode));
          if (stepFrame(frames, depth + 1, paramChild, frame.next, allowGrow)) {
            frame.bound = true;
            depth++;
            continue;
          }
          bindNames.pop();
          bindValues.pop();
        }
      }
    }

    if (frame.bound) {
      bindNames.pop();
      bindValues.pop();
      frame.bound = false;
    }
    const wc = node.wildcardChild;
    if (wc !== undefined) {
      bindNames.push('*');
      bindValues.push(decodeParam(path.slice(frame.pos), decode));
      const handler = getMethodEntry(wc, method);
      if (handler !== undefined) return handler;
      bindNames.pop();
      bindValues.pop();
    }
    depth--;
  }

  return null;
}
