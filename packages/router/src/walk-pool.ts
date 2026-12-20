import type { HttpMethod } from '@nextrush/types';
import {
  BIT_DEEP,
  BIT_WILDCARD,
  type HandlerEntry,
  type PrecedenceKey,
  type TrieNode,
} from './segment-trie';
import { decodeParam, foldSegment } from './matching';

export type { PrecedenceKey };

export interface WalkFrame {
  node: TrieNode;
  pos: number;
  stage: 0 | 1 | 2 | 3;
  constrainedIdx: number;
  constrainedValidMask: number;
  constrainedScannedTo: number;
  seg: string;
  decodedSeg: string | undefined;
  next: number;
  bound: boolean;
}

export interface WalkPool {
  frames: WalkFrame[];
  bindNames: string[];
  bindValues: string[];
}

function makeFrame(node: TrieNode, pos: number): WalkFrame {
  return {
    node,
    pos,
    stage: 0,
    constrainedIdx: 0,
    constrainedValidMask: 0,
    constrainedScannedTo: -1,
    seg: '',
    decodedSeg: undefined,
    next: 0,
    bound: false,
  };
}

function resetFrame(f: WalkFrame, node: TrieNode, pos: number): void {
  f.node = node;
  f.pos = pos;
  f.stage = 0;
  f.constrainedIdx = 0;
  f.constrainedValidMask = 0;
  f.constrainedScannedTo = -1;
  f.seg = '';
  f.decodedSeg = undefined;
  f.next = 0;
  f.bound = false;
}

export function precedenceOf(entry: HandlerEntry): PrecedenceKey {
  if (entry.precedence !== undefined) return entry.precedence;
  const segs = entry.routePattern.split('/').filter((s) => s.length > 0);
  const ranks = segs.map((s) =>
    s.startsWith(':') ? (s.includes('<') ? 1 : 2) : s === '*' || s === '**' ? 3 : 0
  );
  const computed: PrecedenceKey = {
    ranks,
    routeId: entry.routeId,
    wildcard: ranks.length > 0 && ranks[ranks.length - 1] === 3,
  };
  entry.precedence = computed;
  return computed;
}

export function comparePrecedenceKeys(a: PrecedenceKey, b: PrecedenceKey): number {
  const len = Math.min(a.ranks.length, b.ranks.length);
  for (let i = 0; i < len; i++) {
    if (a.ranks[i] !== b.ranks[i]) return a.ranks[i]! - b.ranks[i]!;
  }
  if (a.ranks.length !== b.ranks.length) {
    if (a.wildcard && !b.wildcard) return 1;
    if (b.wildcard && !a.wildcard) return -1;
  }
  return a.routeId - b.routeId;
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

function isTrailingMismatch(
  strictTrailing: boolean,
  pathTrailing: boolean,
  entry: HandlerEntry
): boolean {
  return (
    strictTrailing &&
    entry.isWildcard !== true &&
    pathTrailing !== (entry.routePattern.length > 1 && entry.routePattern.endsWith('/'))
  );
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
  segCount = -1,
  strictTrailing = false
): HandlerEntry | null {
  const pathTrailing = strictTrailing && path.length > 1 && path.charCodeAt(path.length - 1) === 0x2f;
  const allowGrow = pool === undefined;
  const frames = pool !== undefined ? pool.frames : [makeFrame(root, startPos)];
  const first = frames[0];
  if (first === undefined) return null;
  resetFrame(first, root, startPos);

  let collectBest = false;
  let bestEntry: HandlerEntry | null = null;
  let bestKey: PrecedenceKey | null = null;
  let bestNames: string[] | null = null;
  let bestValues: string[] | null = null;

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
          if (handler !== undefined && !isTrailingMismatch(strictTrailing, pathTrailing, handler)) {
            if (!collectBest) return handler;
            const key = precedenceOf(handler);
            if (bestEntry === null || comparePrecedenceKeys(key, bestKey!) < 0) {
              bestEntry = handler;
              bestKey = key;
              bestNames = bindNames.slice();
              bestValues = bindValues.slice();
            }
          }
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
          const decoded = frame.decodedSeg ?? (frame.decodedSeg = decodeParam(frame.seg, decode));
          if (frame.constrainedIdx === 0 && constrained.length > 1 && !collectBest) {
            let firstValidIdx = -1;
            let validMask = 0;
            let scannedTo = -1;
            for (let i = 0; i < constrained.length; i++) {
              scannedTo = i;
              const childNode = constrained[i]!;
              if (
                ((childNode.depthMask ?? -1) & remMask) !== 0 &&
                (childNode.constraintValidator === undefined ||
                  childNode.constraintValidator(decoded))
              ) {
                if (i < 31) validMask |= 1 << i;
                if (firstValidIdx === -1) {
                  firstValidIdx = i;
                } else {
                  collectBest = true;
                  break;
                }
              }
            }
            frame.constrainedValidMask = validMask;
            frame.constrainedScannedTo = scannedTo;
            if (firstValidIdx === -1) {
              frame.constrainedIdx = constrained.length;
            } else {
              frame.constrainedIdx = firstValidIdx + 1;
              const child = constrained[firstValidIdx]!;
              const paramName = child.paramName;
              if (paramName !== undefined && stepFrame(frames, depth + 1, child, frame.next, allowGrow)) {
                bindNames.push(paramName);
                bindValues.push(decoded);
                frame.bound = true;
                depth++;
                continue;
              }
            }
          } else {
            let stepped = false;
            while (frame.constrainedIdx < constrained.length) {
              const idx = frame.constrainedIdx++;
              const child = constrained[idx]!;
              if (idx <= frame.constrainedScannedTo && idx < 31) {
                if ((frame.constrainedValidMask & (1 << idx)) === 0) continue;
              } else {
                if (((child.depthMask ?? -1) & remMask) === 0) continue;
                if (child.constraintValidator !== undefined && !child.constraintValidator(decoded)) {
                  continue;
                }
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
          if (paramName === undefined) {
            if (!collectBest) return null;
          } else {
            bindNames.push(paramName);
            bindValues.push(frame.decodedSeg ?? (frame.decodedSeg = decodeParam(frame.seg, decode)));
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
      if (handler !== undefined) {
        if (!collectBest) return handler;
        const key = precedenceOf(handler);
        if (bestEntry === null || comparePrecedenceKeys(key, bestKey!) < 0) {
          bestEntry = handler;
          bestKey = key;
          bestNames = bindNames.slice();
          bestValues = bindValues.slice();
        }
      }
      bindNames.pop();
      bindValues.pop();
    }
    depth--;
  }

  if (bestEntry !== null && bestNames !== null && bestValues !== null) {
    bindNames.length = 0;
    bindValues.length = 0;
    for (const name of bestNames) bindNames.push(name);
    for (const value of bestValues) bindValues.push(value);
    return bestEntry;
  }
  return null;
}
