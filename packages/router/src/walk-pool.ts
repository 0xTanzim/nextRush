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
  order: number[];
}

export interface WalkPool {
  frames: WalkFrame[];
  bindNames: string[];
  bindValues: string[];
}

function makeFrame(node: TrieNode, pos: number): WalkFrame {
  return { node, pos, stage: 0, constrainedIdx: 0, seg: '', next: 0, bound: false, order: [] };
}

function resetFrame(f: WalkFrame, node: TrieNode, pos: number): void {
  f.node = node;
  f.pos = pos;
  f.stage = 0;
  f.constrainedIdx = 0;
  f.seg = '';
  f.next = 0;
  f.bound = false;
  f.order.length = 0;
}

interface PrecedenceKey {
  ranks: number[];
  routeId: number;
  wildcard: boolean;
}

function comparePrecedenceKeys(a: PrecedenceKey, b: PrecedenceKey): number {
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

const precedenceKeyCache = new WeakMap<
  TrieNode,
  { version: number; byKey: Map<string, PrecedenceKey> }
>();

function subtreeBestPrecedenceKey(
  child: TrieNode,
  method: HttpMethod,
  remainingAfter: number,
  rootVersion: number
): PrecedenceKey {
  const cacheKey = String(method) + ':' + String(remainingAfter);
  let slot = precedenceKeyCache.get(child);
  if (slot === undefined || slot.version !== rootVersion) {
    slot = { version: rootVersion, byKey: new Map() };
    precedenceKeyCache.set(child, slot);
  }
  const cached = slot.byKey.get(cacheKey);
  if (cached !== undefined) return cached;
  const computed = computeSubtreeBestPrecedenceKey(child, method, remainingAfter);
  slot.byKey.set(cacheKey, computed);
  return computed;
}

function computeSubtreeBestPrecedenceKey(
  child: TrieNode,
  method: HttpMethod,
  remainingAfter: number
): PrecedenceKey {
  const depthCap = remainingAfter >= 0 ? remainingAfter : 8;
  const bestHolder: { key: PrecedenceKey | null } = { key: null };
  const consider = (ranks: number[], routeId: number, wildcard: boolean): void => {
    const key: PrecedenceKey = { ranks, routeId, wildcard };
    if (bestHolder.key === null || comparePrecedenceKeys(key, bestHolder.key) < 0) {
      bestHolder.key = key;
    }
  };
  const stack: { node: TrieNode; depth: number; ranks: number[]; wildcard: boolean }[] = [
    { node: child, depth: 0, ranks: [], wildcard: false },
  ];
  while (stack.length > 0) {
    const { node, depth, ranks, wildcard } = stack.pop()!;
    const entry = node.handlers.get(method);
    if (entry !== undefined) {
      if (wildcard || remainingAfter < 0 || depth === remainingAfter) {
        consider(ranks, entry.routeId, wildcard);
      }
    }
    if (depth >= depthCap) continue;
    for (const c of node.children.values()) {
      stack.push({ node: c, depth: depth + 1, ranks: [...ranks, 0], wildcard });
    }
    if (node.constrainedParamChildren !== undefined) {
      for (const c of node.constrainedParamChildren) {
        stack.push({ node: c, depth: depth + 1, ranks: [...ranks, 1], wildcard });
      }
    }
    if (node.paramChild !== undefined) {
      stack.push({ node: node.paramChild, depth: depth + 1, ranks: [...ranks, 2], wildcard });
    }
    if (node.wildcardChild !== undefined) {
      stack.push({
        node: node.wildcardChild,
        depth: depth + 1,
        ranks: [...ranks, 3],
        wildcard: true,
      });
    }
  }
  return bestHolder.key ?? { ranks: [], routeId: Number.POSITIVE_INFINITY, wildcard: false };
}

export function createWalkPool(maxDepth: number): WalkPool {
  const frames: WalkFrame[] = [];
  for (let i = 0; i <= maxDepth; i++) frames.push(makeFrame(undefined as unknown as TrieNode, 0));
  return { frames, bindNames: [], bindValues: [] };
}

const entryPrecedenceKeys = new WeakMap<HandlerEntry, PrecedenceKey>();

function entryPrecedenceKey(entry: HandlerEntry): PrecedenceKey {
  const cached = entryPrecedenceKeys.get(entry);
  if (cached !== undefined) return cached;
  const segs = entry.routePattern.split('/').filter((s) => s.length > 0);
  const ranks = segs.map((s) =>
    s === '*' || s === '**' ? 3 : s.includes('<') ? 1 : s.startsWith(':') ? 2 : 0
  );
  const key: PrecedenceKey = {
    ranks,
    routeId: entry.routeId,
    wildcard: ranks.length > 0 && ranks[ranks.length - 1] === 3,
  };
  entryPrecedenceKeys.set(entry, key);
  return key;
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

  let collectBest = false;
  const bestRec: {
    entry: HandlerEntry | null;
    key: PrecedenceKey | null;
    names: string[];
    values: string[];
  } = { entry: null, key: null, names: [], values: [] };
  const recordMatch = (entry: HandlerEntry): void => {
    const key = entryPrecedenceKey(entry);
    if (bestRec.entry === null || comparePrecedenceKeys(key, bestRec.key!) < 0) {
      bestRec.entry = entry;
      bestRec.key = key;
      bestRec.names = bindNames.slice();
      bestRec.values = bindValues.slice();
    }
  };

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
          if (handler !== undefined) {
            if (!collectBest) return handler;
            recordMatch(handler);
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
        if (
          constrained !== undefined &&
          frame.constrainedIdx < constrained.length &&
          frame.order.length === 0 &&
          constrained.length > 1
        ) {
          const remainingAfter = segCount >= 0 ? segCount - depth - 1 : -1;
          const candidates: { index: number; key: PrecedenceKey }[] = [];
          for (let i = 0; i < constrained.length; i++) {
            const c = constrained[i]!;
            if (((c.depthMask ?? -1) & remMask) !== 0) {
              candidates.push({
                index: i,
                key: subtreeBestPrecedenceKey(c, method, remainingAfter, root.version ?? 0),
              });
            }
          }
          if (candidates.length > 1) {
            const decodedForCheck = decodeParam(frame.seg, decode);
            let passing = 0;
            for (const c of candidates) {
              const childNode = constrained[c.index]!;
              if (
                childNode.constraintValidator === undefined ||
                childNode.constraintValidator(decodedForCheck)
              ) {
                passing++;
              }
            }
            if (passing > 1) collectBest = true;
            candidates.sort((a, b) => comparePrecedenceKeys(a.key, b.key));
            for (const c of candidates) frame.order.push(c.index);
          }
        }
        if (constrained !== undefined && frame.constrainedIdx < constrained.length) {
          const decoded = decodeParam(frame.seg, decode);
          let stepped = false;
          const total = frame.order.length > 0 ? frame.order.length : constrained.length;
          while (frame.constrainedIdx < total) {
            const childIndex =
              frame.order.length > 0 ? frame.order[frame.constrainedIdx]! : frame.constrainedIdx;
            frame.constrainedIdx++;
            const child = constrained[childIndex]!;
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
          if (paramName === undefined) {
            if (!collectBest) return null;
          } else {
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
        recordMatch(handler);
      }
      bindNames.pop();
      bindValues.pop();
    }
    depth--;
  }

  if (bestRec.entry !== null) {
    bindNames.length = 0;
    bindValues.length = 0;
    for (const name of bestRec.names) bindNames.push(name);
    for (const value of bestRec.values) bindValues.push(value);
    return bestRec.entry;
  }
  return null;
}
