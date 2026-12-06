import type { Context } from '@nextrush/types';
import { SEG_ENDS, SEG_STARTS } from './canonicalize';
import {
  createEmptyParamRecord,
  createParam1,
  createParam2,
  EMPTY_PARAMS,
} from './constants';
import { decodeParam } from './matching';
import { methodToId, type HandlerEntry, type TrieNode } from './segment-trie';

const DOD_BUCKET_CAP = 16;
export const DOD_FALLBACK = {} as HandlerEntry;

export type DodRoute = readonly [
  segs: readonly (string | null)[],
  pNames: readonly string[],
  pPos: readonly number[],
  entry: HandlerEntry,
  staticMask: number,
];

export type DodDepthBucket = [
  byFirst?: Map<string, DodRoute[]>,
  paramFirst?: DodRoute[],
  smallFirst?: readonly (string | readonly DodRoute[])[],
];

export type DodRouteTable = [
  hasAnyWildcard: boolean,
  taintedFirstSegs: ReadonlySet<string> | undefined,
  wildcardUnderParam: boolean,
  byMethod: (readonly (DodDepthBucket | undefined)[] | undefined)[],
];

interface DodBuildState {
  hasAnyWildcard: boolean;
  wildcardUnderParam: boolean;
  taintedFirstSegs: Set<string> | undefined;
  readonly byMethod: ((DodDepthBucket | undefined)[] | undefined)[];
}

function cmpDod(a: DodRoute, b: DodRoute): number {
  const sa = a[0];
  const sb = b[0];
  for (let i = 0; i < sa.length; i++) {
    const ka = sa[i] === null ? 1 : 0;
    const kb = sb[i] === null ? 1 : 0;
    if (ka !== kb) return ka - kb;
  }
  return 0;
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
  out: DodBuildState
): void {
  if (node.wildcardChild !== undefined) {
    out.hasAnyWildcard = true;
    if (curSegs.length > 0) {
      const s0 = curSegs[0];
      if (s0 !== null && s0 !== undefined) {
        (out.taintedFirstSegs ??= new Set<string>()).add(s0);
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
    const staticMask = computeStaticMask(segs);
    const firstSeg = segs[0];
    for (const [method, entry] of node.handlers) {
      const mId = methodToId(method);
      if (mId < 0) continue;
      const depths = (out.byMethod[mId] ??= []);
      const bucket = (depths[depth] ??= []);
      const route: DodRoute = [segs, pNames, pPos, entry, staticMask];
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
      collectTrieDod(child, curSegs, curNames, curPos, out);
      curSegs.pop();
    }
  }

  if (node.paramChild !== undefined) {
    curPos.push(depth);
    curNames.push(node.paramChild.paramName ?? '');
    curSegs.push(null);
    collectTrieDod(node.paramChild, curSegs, curNames, curPos, out);
    curSegs.pop();
    curNames.pop();
    curPos.pop();
  }
}

export function buildDodTable(root: TrieNode): DodRouteTable {
  const out: DodBuildState = {
    hasAnyWildcard: false,
    wildcardUnderParam: false,
    taintedFirstSegs: undefined,
    byMethod: new Array(10) as ((DodDepthBucket | undefined)[] | undefined)[],
  };
  collectTrieDod(root, [], [], [], out);
  for (const depths of out.byMethod) {
    if (depths === undefined) continue;
    for (const b of depths) {
      if (b === undefined) continue;
      if (b[1] && b[1].length > 1) b[1].sort(cmpDod);
      const firstMap = b[0];
      if (!firstMap) continue;
      const small: (string | readonly DodRoute[])[] | undefined =
        firstMap.size <= 10 ? [] : undefined;
      for (const [k, list] of firstMap) {
        if (list.length > 1) list.sort(cmpDod);
        if (small !== undefined) small.push(k, list);
      }
      if (small !== undefined) b[2] = small;
    }
  }
  return [out.hasAnyWildcard, out.taintedFirstSegs, out.wildcardUnderParam, out.byMethod];
}

function pickParamValue(
  pos: readonly number[] | undefined,
  values: readonly string[] | string,
  index: number,
  decodeValues: boolean
): string {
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
  decodeValues = false
): Record<string, string> {
  const count = names.length;
  if (count === 0) return EMPTY_PARAMS;
  if (count === 1) {
    return createParam1(names[0] ?? '', pickParamValue(pos, values, 0, decodeValues));
  }
  if (count === 2) {
    return createParam2(
      names[0] ?? '',
      pickParamValue(pos, values, 0, decodeValues),
      names[1] ?? '',
      pickParamValue(pos, values, 1, decodeValues)
    );
  }
  const params = createEmptyParamRecord();
  for (let i = 0; i < count; i++) {
    const k = names[i];
    if (k !== undefined) params[k] = pickParamValue(pos, values, i, decodeValues);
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
  for (const r of list) {
    if (matchRouteMaskSegments(r, startIdx, lookupPath)) {
      ctx.params = buildParams(r[1], r[2], valuePath, decodeValues);
      return r[3];
    }
  }
  return undefined;
}
