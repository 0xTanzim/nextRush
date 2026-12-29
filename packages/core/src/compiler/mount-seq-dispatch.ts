import { appendStagesWithAfter, composePipeline } from '@nextrush/stage/exec';
import { StageKind } from '@nextrush/stage-meta';
import type {
  CompiledRouteIR,
  CompiledSlot,
  Context,
  Middleware,
  StageIR,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';

export interface MountSeqSpec {
  readonly mountSeq?: number;
  readonly prefixes: readonly string[];
  readonly patterns?: readonly string[];
  readonly ordinals?: readonly number[];
}

export interface MountSeqRoute {
  readonly id?: number;
  readonly method: string;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly mountOrdinal?: number;
}

export type MountSeqTable = ReadonlyMap<number | string, number>;

export interface MountSegmentAssignmentView {
  readonly spec: { readonly index: number; readonly prefixes: readonly string[] };
  readonly patterns: ReadonlySet<string> | undefined;
  readonly routeIds: ReadonlySet<number>;
  readonly caseSensitive?: boolean;
}

export interface MountSegmentPlan {
  readonly preStages: StageIR[];
  readonly mountSeq?: number;
  readonly assignment?: MountSegmentAssignmentView;
}

type GuardTuple = unknown[];

interface GuardCarrier extends Context {
  path: string;
  originalPath?: string;
  params: Record<string, string>;
  _canonicalValuePath?: string;
  _canonicalForPath?: string;
  _guardCache?: GuardTuple;
}

type RouteLike = Pick<CompiledRouteIR, 'id' | 'method' | 'pattern' | 'mountPrefix'>;

const POOL: GuardTuple[] = [];
const CTX_KEYS = ['path', 'originalPath', 'params', '_canonicalValuePath', '_canonicalForPath'] as const;

const routeKey = (r: { readonly method: string; readonly pattern: string }): string =>
  `${r.method} ${r.pattern}`;

export function matchMountPrefix(
  hit: string | undefined,
  prefixes: readonly string[],
  root = true
): boolean {
  return (
    hit != null &&
    prefixes.some((p) => (p === '/' ? root || hit === '/' : (hit + '/').startsWith(p + '/')))
  );
}

export function assignMountSeq(
  routes: readonly MountSeqRoute[],
  specs: readonly MountSeqSpec[],
  cs = false
): MountSeqTable {
  const last = new Map<string, number>();
  const ordMap = new Map<number, number[]>();
  const fold = (x?: string) => (cs ? x : x?.toLowerCase());
  let cur = 0;

  const folded = specs.map((s, si) => {
    const { patterns: pats, prefixes: pfxs } = s;
    for (const o of s.ordinals ?? (pats && !pats.length ? [] : pfxs.map(() => cur++))) {
      if (!ordMap.get(o)?.push(si)) ordMap.set(o, [si]);
      if (o >= cur) cur = o + 1;
    }
    pats?.forEach((p) => last.set(p, si));
    return pfxs.map(fold as (p: string) => string);
  });

  const hasOrd = routes.some((r) => r.mountOrdinal != null);
  const table = new Map<number | string, number>();

  for (const r of routes) {
    const key = routeKey(r);
    const pfx = fold(r.mountPrefix);
    const ord = r.mountOrdinal;
    const c = last.get(key);
    const oi = ordMap.get(ord!);
    const o =
      c! >= 0 &&
      matchMountPrefix(pfx, folded[c!]!) &&
      (ord != null ? oi?.includes(c!) : !specs[c!]!.ordinals?.length)
        ? c!
        : hasOrd
          ? (oi?.find((i) => c! >= 0 || !specs[i]!.patterns) ?? -1)
          : specs.findIndex((s, i) => !s.patterns && matchMountPrefix(pfx, folded[i]!));
    if (o >= 0) table.set(r.id! >= 2 ? r.id! : key, o);
  }

  return table;
}

function assignmentOwnsRoute(a: MountSegmentAssignmentView, r: RouteLike): boolean {
  if (a.patterns !== undefined) {
    if (r.id >= 2 && a.routeIds.size === a.patterns.size) {
      return a.routeIds.has(r.id);
    }
    return a.patterns.has(routeKey(r));
  }
  if (a.routeIds.size > 0 && a.routeIds.has(r.id)) return true;
  if (r.mountPrefix === undefined) return false;
  const cs = a.caseSensitive === true;
  const pfx = cs ? r.mountPrefix : r.mountPrefix.toLowerCase();
  const prefixes = cs ? a.spec.prefixes : a.spec.prefixes.map((p) => p.toLowerCase());
  return matchMountPrefix(pfx, prefixes);
}

export function routeOwner(
  r: RouteLike,
  guards: readonly MountSegmentPlan[],
  table?: MountSeqTable,
  checkDup = false
): number {
  if (table !== undefined) {
    return table.get(r.id >= 2 ? r.id : routeKey(r)) ?? -1;
  }
  let found = -1;
  for (let i = 0; i < guards.length; i++) {
    const a = guards[i]!.assignment;
    if (a !== undefined && assignmentOwnsRoute(a, r)) {
      if (found !== -1) {
        return checkDup ? -2 : found;
      }
      found = i;
    }
  }
  return found;
}

function syncCtx(c: GuardCarrier, arr: unknown[], write?: 1): void {
  for (let i = 5; i--; ) {
    const k = CTX_KEYS[i]!;
    if (write) {
      if (c[k] !== arr[i]) (c as unknown as Record<string, unknown>)[k] = arr[i];
    } else {
      arr[i] = c[k];
    }
  }
  if (!write) arr.length = 5;
}

function restoreCtx(
  c: GuardCarrier,
  path: string,
  orig: string | undefined,
  params: Record<string, string>,
  cv: string | undefined,
  cf: string | undefined
): void {
  if (c.path !== path) c.path = path;
  if (c.originalPath !== orig) c.originalPath = orig;
  if (c.params !== params) c.params = params;
  if (c._canonicalValuePath !== cv) c._canonicalValuePath = cv;
  if (c._canonicalForPath !== cf) c._canonicalForPath = cf;
}

function freeCache(c: GuardCarrier, token: unknown): void {
  const e = c._guardCache;
  if (e && e[9] === token) {
    c._guardCache = undefined;
    if (POOL.length < 64) {
      e.length = 0;
      POOL.push(e);
    }
  }
}

export function compileMountSeq(
  guards: readonly MountSegmentPlan[],
  rootPre: readonly StageIR[],
  table: MountSeqTable | undefined,
  warnDouble: boolean,
  resolveSlot: (ctx: Context) => CompiledSlot | null | undefined,
  execSlot: (ctx: Context, slot: CompiledSlot) => Promise<void>,
  dispatchMiss: (ctx: Context) => Promise<void>
): (ctx: Context) => Promise<void> {
  const n = guards.length;
  const pre = [...guards.map((g) => g.preStages), rootPre];
  const lastA = pre.findLastIndex((st) => st.some((s) => s.kind === StageKind.AFTER));
  const pass = (next?: (() => Promise<void>) | false) => (next ? next() : RESOLVED_PROMISE);
  const finish = (c: GuardCarrier, s: CompiledSlot | null | undefined) => (
    freeCache(c, fns), s ? execSlot(c, s) : s === null ? RESOLVED_PROMISE : dispatchMiss(c)
  );

  const fns: Middleware[] = [];
  pre.forEach((st, si) => {
    const isTerm = si === n;
    const after = si < lastA;
    appendStagesWithAfter(fns, st, after);
    if (si !== n - 1 || rootPre.length) {
      fns.push((c: GuardCarrier, next?: () => Promise<void>) => {
        if (c.responded) return freeCache(c, fns), pass(after && next);
        const { method: m, path: p } = c;
        let e = c._guardCache;
        if (e?.[9] === fns && e[5] === m && e[6] === p) {
          if (!isTerm && e[8] !== si) return pass(next);
          const s = e[7] as CompiledSlot | undefined;
          if (s) syncCtx(c, e, 1);
          return finish(c, s);
        }
        const savedOrig = c.originalPath;
        const savedParams = c.params;
        const savedCv = c._canonicalValuePath;
        const savedCf = c._canonicalForPath;
        let slot: CompiledSlot | null | undefined;
        let owner = -1;
        try {
          slot = resolveSlot(c);
          owner = slot && !isTerm ? routeOwner(slot.route, guards, table) : -1;
        } catch (err) {
          restoreCtx(c, p, savedOrig, savedParams, savedCv, savedCf);
          freeCache(c, fns);
          throw err;
        }
        if (slot === null || isTerm || owner === si) return finish(c, slot);
        if (e !== undefined && e[9] !== fns) {
          restoreCtx(c, p, savedOrig, savedParams, savedCv, savedCf);
          return pass(next);
        }
        e ??= c._guardCache = POOL.pop() ?? [];
        syncCtx(c, e);
        e.push(m, p, slot, owner, fns);
        restoreCtx(c, p, savedOrig, savedParams, savedCv, savedCf);
        return pass(next);
      });
    }
  });
  return composePipeline(fns, warnDouble, true);
}
