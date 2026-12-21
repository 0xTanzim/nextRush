import type { Context } from '@nextrush/types';
import { SEG_ENDS, SEG_STARTS } from './canonicalize';
import {
  createEmptyParamRecord,
  createParam1,
  createParam2,
  EMPTY_PARAMS,
} from './constants';
import { decodeParam } from './matching';
import type { ParamConstraintValidator } from './param-constraints';
import { methodToId, type HandlerEntry, type TrieNode } from './segment-trie';
import { comparePrecedenceKeys, precedenceOf } from './walk-pool';

const DOD_BUCKET_CAP = 16;
export const DOD_FALLBACK = {} as HandlerEntry;

export type DodRoute = readonly [
  segs: readonly (string | null)[],
  pNames: readonly string[],
  pPos: readonly number[],
  entry: HandlerEntry,
  staticMask: number,
  pValidators: readonly (ParamConstraintValidator | undefined)[] | undefined,
  rank: number,
];

export type DodSplitBucket = readonly [
  splitIdx: number,
  splitMap: Map<string, DodRoute[]>,
  wildcardTail: readonly DodRoute[] | undefined,
  smallSplit?: readonly (string | readonly DodRoute[])[],
];

export type DodDepthBucket = [
  byFirst?: Map<string, DodRoute[]>,
  paramFirst?: DodRoute[],
  smallFirst?: readonly (string | readonly DodRoute[])[],
  splitByFirst?: Map<string, DodSplitBucket>,
];

export type DodRouteTable = [
  hasAnyWildcard: boolean,
  taintedFirstSegs: ReadonlySet<string> | undefined,
  wildcardUnderParam: boolean,
  byMethod: (readonly (DodDepthBucket | undefined)[] | undefined)[],
  prefixWildcards: (Map<string, HandlerEntry> | undefined)[] | undefined,
];

interface DodBuildState {
  hasAnyWildcard: boolean;
  wildcardUnderParam: boolean;
  taintedFirstSegs: Set<string> | undefined;
  readonly byMethod: ((DodDepthBucket | undefined)[] | undefined)[];
  prefixWildcards: (Map<string, HandlerEntry> | undefined)[] | undefined;
  nextRank: number;
}

function cmpDod(a: DodRoute, b: DodRoute): number {
  return comparePrecedenceKeys(precedenceOf(a[3]), precedenceOf(b[3]));
}

function computeStaticMask(segs: readonly (string | null)[]): number {
  if (segs.length > 30) return -1;
  let mask = 0;
  for (let i = 0; i < segs.length; i++) {
    if (segs[i] !== null) mask |= 1 << i;
  }
  return mask;
}

function collectTrieDod(
  node: TrieNode,
  curSegs: (string | null)[],
  curNames: string[],
  curPos: number[],
  curValidators: (ParamConstraintValidator | undefined)[],
  hasConstrained: boolean,
  out: DodBuildState
): void {
  if (node.wildcardChild !== undefined) {
    out.hasAnyWildcard = true;
    if (curSegs.length > 0) {
      const s0 = curSegs[0];
      if (s0 !== null && s0 !== undefined) {
        const isUnambiguousPrefixWildcard =
          curSegs.length === 1 &&
          node.children.size === 0 &&
          node.paramChild === undefined &&
          node.constrainedParamChildren === undefined;
        if (isUnambiguousPrefixWildcard) {
          const wcHandlers = node.wildcardChild.handlers;
          for (const [method, entry] of wcHandlers) {
            const mId = methodToId(method);
            if (mId < 0) continue;
            const table = (out.prefixWildcards ??= new Array(10) as (Map<string, HandlerEntry> | undefined)[]);
            const m = (table[mId] ??= new Map<string, HandlerEntry>());
            m.set(s0, entry);
          }
        } else {
          (out.taintedFirstSegs ??= new Set<string>()).add(s0);
        }
      } else {
        out.wildcardUnderParam = true;
      }
    }
  }

  const depth = curSegs.length;
  if (depth > 0 && curNames.length > 0 && node.handlers.size > 0) {
    const segs = curSegs.slice();
    const pNames = curNames.slice();
    const pPos = curPos.slice();
    const pValidators = hasConstrained ? curValidators.slice() : undefined;
    const staticMask = computeStaticMask(segs);
    const firstSeg = segs[0];
    const rank = out.nextRank++;
    for (const [method, entry] of node.handlers) {
      const mId = methodToId(method);
      if (mId < 0) continue;
      const depths = (out.byMethod[mId] ??= []);
      const bucket = (depths[depth] ??= []);
      const route: DodRoute = [segs, pNames, pPos, entry, staticMask, pValidators, rank];
      if (firstSeg === null || firstSeg === undefined) {
        (bucket[1] ??= []).push(route);
      } else {
        const m = (bucket[0] ??= new Map<string, DodRoute[]>());
        const existing = m.get(firstSeg);
        if (existing === undefined) m.set(firstSeg, [route]);
        else existing.push(route);
      }
    }
  }

  if (node.children.size > 0) {
    for (const [segKey, child] of node.children) {
      curSegs.push(segKey);
      collectTrieDod(child, curSegs, curNames, curPos, curValidators, hasConstrained, out);
      curSegs.pop();
    }
  }

  if (node.constrainedParamChildren !== undefined) {
    for (const child of node.constrainedParamChildren) {
      curPos.push(depth);
      curNames.push(child.paramName ?? '');
      curValidators.push(child.constraintValidator);
      curSegs.push(null);
      collectTrieDod(child, curSegs, curNames, curPos, curValidators, true, out);
      curSegs.pop();
      curValidators.pop();
      curNames.pop();
      curPos.pop();
    }
  }

  if (node.paramChild !== undefined) {
    curPos.push(depth);
    curNames.push(node.paramChild.paramName ?? '');
    curValidators.push(undefined);
    curSegs.push(null);
    collectTrieDod(node.paramChild, curSegs, curNames, curPos, curValidators, hasConstrained, out);
    curSegs.pop();
    curValidators.pop();
    curNames.pop();
    curPos.pop();
  }
}

function tryBuildSplitBucket(list: readonly DodRoute[]): DodSplitBucket | undefined {
  const depth = list[0]?.[0].length ?? 0;
  if (depth < 2) return undefined;

  let bestIdx = -1;
  let bestDistinct = 1;
  let bestMaxGroup = list.length;

  for (let idx = 1; idx < depth; idx++) {
    const counts = new Map<string, number>();
    let nullCount = 0;
    for (const route of list) {
      const seg = route[0][idx];
      if (seg === null || seg === undefined) {
        nullCount++;
      } else {
        counts.set(seg, (counts.get(seg) ?? 0) + 1);
      }
    }
    if (counts.size < 2 || nullCount > DOD_BUCKET_CAP) continue;

    if (nullCount > 0) {
      const minTailRank = new Int8Array(idx).fill(127);
      const maxSplitRank = new Int8Array(idx).fill(-1);
      for (let i = 0; i < list.length; i++) {
        const route = list[i]!;
        const ranks = precedenceOf(route[3]).ranks;
        const isTail = route[0][idx] === null;
        for (let p = 1; p < idx; p++) {
          const rank = ranks[p] ?? 2;
          if (isTail) {
            if (rank < minTailRank[p]!) minTailRank[p] = rank;
          } else if (rank > maxSplitRank[p]!) {
            maxSplitRank[p] = rank;
          }
        }
      }
      let precedenceSafe = true;
      for (let p = 1; p < idx; p++) {
        if (minTailRank[p]! < maxSplitRank[p]!) {
          precedenceSafe = false;
          break;
        }
      }
      if (!precedenceSafe) continue;
    }

    let maxG = 0;
    for (const c of counts.values()) {
      if (c > maxG) maxG = c;
    }
    if (
      counts.size > bestDistinct ||
      (counts.size === bestDistinct && maxG < bestMaxGroup)
    ) {
      bestDistinct = counts.size;
      bestMaxGroup = maxG;
      bestIdx = idx;
    }
  }

  if (bestIdx < 0) return undefined;

  const splitMap = new Map<string, DodRoute[]>();
  let wildcardTail: DodRoute[] | undefined;
  for (const r of list) {
    const seg = r[0][bestIdx];
    if (seg === null || seg === undefined) {
      (wildcardTail ??= []).push(r);
    } else {
      const bucket = splitMap.get(seg);
      if (bucket === undefined) splitMap.set(seg, [r]);
      else bucket.push(r);
    }
  }
  let smallSplit: (string | readonly DodRoute[])[] | undefined;
  if (splitMap.size <= 10) {
    smallSplit = [];
    for (const [k, sub] of splitMap) {
      if (sub.length > 1) sub.sort(cmpDod);
      smallSplit.push(k, sub);
    }
  } else {
    for (const sub of splitMap.values()) {
      if (sub.length > 1) sub.sort(cmpDod);
    }
  }
  if (wildcardTail !== undefined && wildcardTail.length > 1) {
    wildcardTail.sort(cmpDod);
  }
  return [bestIdx, splitMap, wildcardTail, smallSplit];
}

export function buildDodTable(root: TrieNode): DodRouteTable {
  const out: DodBuildState = {
    hasAnyWildcard: false,
    wildcardUnderParam: false,
    taintedFirstSegs: undefined,
    byMethod: new Array(10) as ((DodDepthBucket | undefined)[] | undefined)[],
    prefixWildcards: undefined,
    nextRank: 0,
  };
  collectTrieDod(root, [], [], [], [], false, out);
  if (out.wildcardUnderParam && out.prefixWildcards !== undefined) {
    out.prefixWildcards = undefined;
  }
  for (const depths of out.byMethod) {
    if (depths === undefined) continue;
    for (const b of depths) {
      if (b === undefined) continue;
      if (b[1] && b[1].length > 1) b[1].sort(cmpDod);
      const firstMap = b[0];
      if (!firstMap) continue;
      const small: (string | readonly DodRoute[])[] | undefined =
        firstMap.size <= 10 ? [] : undefined;
      let splitByFirst: Map<string, DodSplitBucket> | undefined;
      for (const [k, list] of firstMap) {
        if (list.length > 1) list.sort(cmpDod);
        if (list.length > DOD_BUCKET_CAP) {
          const split = tryBuildSplitBucket(list);
          if (split !== undefined) {
            (splitByFirst ??= new Map<string, DodSplitBucket>()).set(k, split);
          }
        }
        if (small !== undefined) small.push(k, list);
      }
      if (small !== undefined) b[2] = small;
      if (splitByFirst !== undefined) b[3] = splitByFirst;
    }
  }
  return [
    out.hasAnyWildcard,
    out.taintedFirstSegs,
    out.wildcardUnderParam,
    out.byMethod,
    out.prefixWildcards,
  ];
}

function pickParamValue(
  pos: readonly number[] | undefined,
  values: readonly string[] | string,
  index: number,
  decodeValues: boolean,
  preDecoded?: readonly (string | undefined)[]
): string {
  const cached = preDecoded !== undefined ? preDecoded[index] : undefined;
  if (cached !== undefined) return cached;
  const idx = pos !== undefined ? pos[index] : undefined;
  const raw =
    idx !== undefined
      ? (values as string).slice(SEG_STARTS[idx], SEG_ENDS[idx])
      : (values as readonly string[])[index];
  if (raw === undefined) return '';
  return decodeValues ? decodeParam(raw, true) : raw;
}

export function buildParams(
  names: readonly string[],
  pos: readonly number[] | undefined,
  values: readonly string[] | string,
  decodeValues = false,
  preDecoded?: readonly (string | undefined)[]
): Record<string, string> {
  const count = names.length;
  if (count === 0) return EMPTY_PARAMS;
  if (count === 1) {
    return createParam1(names[0] ?? '', pickParamValue(pos, values, 0, decodeValues, preDecoded));
  }
  if (count === 2) {
    return createParam2(
      names[0] ?? '',
      pickParamValue(pos, values, 0, decodeValues, preDecoded),
      names[1] ?? '',
      pickParamValue(pos, values, 1, decodeValues, preDecoded)
    );
  }
  const params = createEmptyParamRecord();
  for (let i = 0; i < count; i++) {
    const k = names[i];
    if (k !== undefined) params[k] = pickParamValue(pos, values, i, decodeValues, preDecoded);
  }
  return params;
}

function matchRouteMaskSegments(
  r: DodRoute,
  startIdx: number,
  lookupPath: string
): boolean {
  const segs = r[0];
  const mask = r[4];
  if (mask >= 0) {
    for (let m = startIdx === 1 ? (mask & ~1) : mask; m !== 0; m &= m - 1) {
      const idx = 31 - Math.clz32(m & -m);
      const exp = segs[idx]!;
      const start = SEG_STARTS[idx] ?? 0;
      const end = SEG_ENDS[idx] ?? 0;
      if (end - start !== exp.length || !lookupPath.startsWith(exp, start)) {
        return false;
      }
    }
    return true;
  }
  for (let idx = startIdx; idx < segs.length; idx++) {
    const exp = segs[idx];
    if (exp !== null && exp !== undefined) {
      const start = SEG_STARTS[idx] ?? 0;
      const end = SEG_ENDS[idx] ?? 0;
      if (end - start !== exp.length || !lookupPath.startsWith(exp, start)) {
        return false;
      }
    }
  }
  return true;
}

const VALID_NO_CACHE: readonly (string | undefined)[] = [];

function validateRouteConstraints(
  r: DodRoute,
  valuePath: string,
  decodeValues: boolean
): readonly (string | undefined)[] | undefined {
  const validators = r[5];
  if (validators === undefined) return VALID_NO_CACHE;
  const pPos = r[2];
  let decodedCache: (string | undefined)[] | undefined;
  for (let i = 0; i < validators.length; i++) {
    const validator = validators[i];
    if (validator === undefined) continue;
    const segIdx = pPos[i]!;
    const raw = valuePath.slice(SEG_STARTS[segIdx], SEG_ENDS[segIdx]);
    const val = decodeValues ? decodeParam(raw, true) : raw;
    if (!validator(val)) return undefined;
    if (decodeValues && val !== raw) {
      decodedCache ??= new Array<string | undefined>(validators.length);
      decodedCache[i] = val;
    }
  }
  return decodedCache ?? VALID_NO_CACHE;
}

function probeDodSlice(
  routes: readonly DodRoute[],
  startIdx: number,
  lookupPath: string,
  valuePath: string,
  ctx: Context,
  decodeValues: boolean
): HandlerEntry | undefined {
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i]!;
    if (!matchRouteMaskSegments(r, startIdx, lookupPath)) continue;
    const preDecoded = validateRouteConstraints(r, valuePath, decodeValues);
    if (preDecoded !== undefined) {
      ctx.params = buildParams(
        r[1],
        r[2],
        valuePath,
        decodeValues,
        preDecoded === VALID_NO_CACHE ? undefined : preDecoded
      );
      return r[3];
    }
  }
  return undefined;
}

export function probeDodSplit(
  split: DodSplitBucket,
  startIdx: number,
  lookupPath: string,
  valuePath: string,
  ctx: Context,
  decodeValues = false
): HandlerEntry | undefined {
  const idx = split[0];
  const s = SEG_STARTS[idx] ?? 0;
  const e = SEG_ENDS[idx] ?? 0;
  const small = split[3];
  let sub: readonly DodRoute[] | undefined;
  if (small !== undefined) {
    const segLen = e - s;
    for (let i = 0; i < small.length; i += 2) {
      const key = small[i] as string;
      if (key.length === segLen && lookupPath.startsWith(key, s)) {
        sub = small[i + 1] as readonly DodRoute[];
        break;
      }
    }
  } else {
    sub = split[1].get(lookupPath.slice(s, e));
  }
  if (sub !== undefined) {
    if (sub.length > DOD_BUCKET_CAP) return DOD_FALLBACK;
    const hit = probeDodSlice(sub, startIdx, lookupPath, valuePath, ctx, decodeValues);
    if (hit !== undefined) return hit;
  }
  const tail = split[2];
  return tail !== undefined
    ? probeDodSlice(tail, startIdx, lookupPath, valuePath, ctx, decodeValues)
    : undefined;
}

export function probeDodList(
  list: readonly DodRoute[] | undefined,
  startIdx: number,
  lookupPath: string,
  valuePath: string,
  ctx: Context,
  decodeValues = false
): HandlerEntry | undefined {
  if (list === undefined) return undefined;
  if (list.length > DOD_BUCKET_CAP) return DOD_FALLBACK;
  return probeDodSlice(list, startIdx, lookupPath, valuePath, ctx, decodeValues);
}
