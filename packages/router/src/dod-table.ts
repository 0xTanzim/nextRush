/**
 * @nextrush/router - Lazy Prefix-Partitioned DOD Route Table & Param Builders
 *
 * Builds the flat method -> depth -> first-segment lookup table used on warm
 * param dispatch, plus zero-waste 1-param and N-param object factories.
 *
 * @packageDocumentation
 * @internal
 */

import type { Context, HttpMethod } from '@nextrush/types';
import { SEG_ENDS, SEG_STARTS } from './canonicalize';
import { createEmptyParamRecord, createParam1, EMPTY_PARAMS } from './constants';
import type { HandlerEntry, TrieNode } from './segment-trie';

const DOD_BUCKET_CAP = 32;
export const DOD_FALLBACK = {} as HandlerEntry;

export type DodRoute = readonly [
  segs: readonly (string | null)[],
  pNames: readonly string[],
  pPos: readonly number[],
  entry: HandlerEntry,
];
export type DodDepthBucket = [byFirst?: Map<string, DodRoute[]>, paramFirst?: DodRoute[]];
export type DodRouteTable = [
  hasWildcard: boolean,
  byMethod: Map<HttpMethod, (DodDepthBucket | undefined)[]>,
];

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

function collectTrieDod(
  node: TrieNode,
  curSegs: (string | null)[],
  curNames: string[],
  curPos: number[],
  byMethod: Map<HttpMethod, (DodDepthBucket | undefined)[]>
): boolean {
  if (node.wildcardChild !== undefined) return true;

  const depth = curSegs.length;
  if (depth > 0 && curNames.length > 0 && node.handlers.size > 0) {
    const segs = curSegs.slice();
    const pNames = curNames.slice();
    const pPos = curPos.slice();
    const firstSeg = segs[0];
    for (const [method, entry] of node.handlers) {
      let depths = byMethod.get(method);
      if (depths === undefined) byMethod.set(method, (depths = []));
      const bucket = (depths[depth] ??= []);
      const route: DodRoute = [segs, pNames, pPos, entry];
      if (firstSeg === null || firstSeg === undefined) (bucket[1] ??= []).push(route);
      else {
        const m = (bucket[0] ??= new Map<string, DodRoute[]>());
        const list = m.get(firstSeg);
        if (list === undefined) m.set(firstSeg, [route]);
        else list.push(route);
      }
    }
  }

  if (node.children.size > 0) {
    const visited = new Set<TrieNode>();
    for (const [, child] of node.children) {
      if (visited.has(child)) continue;
      visited.add(child);
      curSegs.push(child.segment);
      if (collectTrieDod(child, curSegs, curNames, curPos, byMethod)) return true;
      curSegs.pop();
    }
  }

  if (node.paramChild !== undefined) {
    curPos.push(depth);
    curNames.push(node.paramChild.paramName ?? '');
    curSegs.push(null);
    if (collectTrieDod(node.paramChild, curSegs, curNames, curPos, byMethod)) return true;
    curSegs.pop();
    curNames.pop();
    curPos.pop();
  }
  return false;
}

export function buildDodTable(root: TrieNode): DodRouteTable {
  const byMethod = new Map<HttpMethod, (DodDepthBucket | undefined)[]>();
  const hasWildcard = collectTrieDod(root, [], [], [], byMethod);
  if (!hasWildcard) {
    for (const [, depths] of byMethod) {
      for (const b of depths) {
        if (b === undefined) continue;
        if (b[1] && b[1].length > 1) b[1].sort(cmpDod);
        if (b[0]) for (const [, list] of b[0]) if (list.length > 1) list.sort(cmpDod);
      }
    }
  }
  return [hasWildcard, byMethod];
}

export function buildParams(
  names: readonly string[],
  pos: readonly number[] | undefined,
  values: readonly string[] | string
): Record<string, string> {
  const count = names.length;
  if (count === 0) return EMPTY_PARAMS;
  if (count === 1) {
    const k0 = names[0] ?? '';
    const idx0 = pos !== undefined ? pos[0] : undefined;
    const v0 =
      idx0 !== undefined
        ? (values as string).slice(SEG_STARTS[idx0], SEG_ENDS[idx0])
        : ((values as readonly string[])[0] ?? '');
    return createParam1(k0, v0);
  }
  const params = createEmptyParamRecord();
  for (let i = 0; i < count; i++) {
    const k = names[i];
    const idx = pos !== undefined ? pos[i] : undefined;
    const v =
      idx !== undefined
        ? (values as string).slice(SEG_STARTS[idx], SEG_ENDS[idx])
        : (values as readonly string[])[i];
    if (k !== undefined && v !== undefined) params[k] = v;
  }
  return params;
}

export function probeDodList(
  list: readonly DodRoute[] | undefined,
  startIdx: number,
  lookupPath: string,
  valuePath: string,
  ctx: Context
): HandlerEntry | undefined {
  if (list === undefined) return undefined;
  if (list.length > DOD_BUCKET_CAP) return DOD_FALLBACK;
  for (const r of list) {
    const segs = r[0];
    let ok = true;
    for (let idx = startIdx; idx < segs.length; idx++) {
      const exp = segs[idx];
      if (exp !== null && exp !== undefined) {
        const start = SEG_STARTS[idx] ?? 0;
        const end = SEG_ENDS[idx] ?? 0;
        if (end - start !== exp.length || !lookupPath.startsWith(exp, start)) {
          ok = false;
          break;
        }
      }
    }
    if (ok) {
      ctx.params = buildParams(r[1], r[2], valuePath);
      return r[3];
    }
  }
  return undefined;
}
