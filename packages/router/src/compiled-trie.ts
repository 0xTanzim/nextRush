import { methodToId } from '@nextrush/http-codec/http';
import {
  DYNAMIC_OVERFLOW_ROUTE_ID,
  RouteCaps,
  StageKind,
  UNMATCHED_ROUTE_ID,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/stage-meta';
import type {
  AllowedMethodsResult,
  CompiledMatcher,
  CompiledRouteIR,
  CompiledRouteMatch,
  Context,
  HttpMethod,
  Middleware,
  ParamConstraintIR,
  ParamDescriptorIR,
  RouteHandler,
  RouteMatch,
  RouteMetadata,
  RouterOptions,
  SourceOrigin,
  StageIR,
} from '@nextrush/types';
import {
  CLASSIFY_SLOT,
  SEG_ENDS,
  SEG_STARTS,
  canonicalizePath,
  classifyAndSplit,
  collapseAndStrip,
  decodeParam,
  foldSegment,
  hasDotSegment,
  isProvablyLowerAscii,
  mayHaveDotSegment,
  splitCanonicalSegments,
  type CanonicalPaths,
} from './canonicalize';
import { createEmptyParamRecord, createParam1, createParam2, EMPTY_PARAMS } from './constants';
import { parseParamSegment, type ParamConstraintValidator } from './param-constraints';
import { createRouteIdTable, type RouteIdTable } from './route-id';

export { methodToId };

export const NodeType = {
  STATIC: 0,
  PARAM: 1,
  WILDCARD: 2,
} as const;

export type NodeType = (typeof NodeType)[keyof typeof NodeType];

export const BIT_WILDCARD = 1 << 28;
export const BIT_DEEP = 1 << 29;
export const FLAG_ALIAS = 1;
export const FLAG_DYN = 2;
export const FLAG_STATIC = 4;

export interface PrecedenceKey {
  readonly ranks: readonly number[];
  readonly routeId: number;
  readonly wildcard: boolean;
}

export interface HandlerEntry {
  handler: RouteHandler;
  middleware: Middleware[];
  autoHead: boolean;
  autoHeadSource?: HandlerEntry;
  metadata?: RouteMetadata;
  routeId: number;
  routePattern: string;
  precedence?: PrecedenceKey;
  mountPrefix: string | undefined;
  mountOrdinal: number | undefined;
  params?: readonly ParamDescriptorIR[];
  isWildcard?: boolean;
  origin?: SourceOrigin;
  groupPrefix?: string;
  isAnyMethod?: boolean;
}

export interface TrieNode {
  segment: string;
  type: NodeType;
  children: Map<string, TrieNode>;
  _k?: string;
  _c?: TrieNode;
  _s?: (string | TrieNode)[];
  paramName?: string;
  constraint?: ParamConstraintIR;
  constraintKey?: string;
  constraintValidator?: ParamConstraintValidator;
  handlers: Map<HttpMethod, HandlerEntry>;
  getEntry?: HandlerEntry;
  _h?: HandlerEntry;
  postEntry?: HandlerEntry;
  wildcardChild?: TrieNode;
  paramChild?: TrieNode;
  constrainedParamChildren?: TrieNode[];
  constrainedParamMap?: Map<string, TrieNode>;
  depthMask?: number;
  _f?: number;
}

export type StaticRouteMap = Map<HttpMethod, Map<string, HandlerEntry>>;

export interface ParsedSegment {
  segment: string;
  type: NodeType;
  paramName?: string;
}

export interface RouterCompiledSlot {
  readonly route: CompiledRouteIR;
  exec?: (ctx: Context) => Promise<void>;
}

export interface CompiledRoutesCache {
  readonly version: number;
  readonly matcher: CompiledMatcher;
  readonly slotsById: readonly (RouterCompiledSlot | undefined)[];
  readonly overflowByKey?: ReadonlyMap<string, RouterCompiledSlot>;
}

export interface MatchState {
  readonly root: TrieNode;
  readonly staticRoutes: StaticRouteMap;
  readonly staticGet?: Map<string, HandlerEntry>;
  readonly staticHead?: Map<string, HandlerEntry>;
  readonly staticPost?: Map<string, HandlerEntry>;
  hasParamRoutes: boolean;
  readonly caseSensitive: boolean;
  readonly strict: boolean;
  readonly decode: boolean;
  readonly routerMiddleware: Middleware[];
  hasUnsafeStaticKey?: boolean;
  version: number;
  maxDepth: number;
  readonly routeIds?: RouteIdTable;
  compiledRoutesCache?: CompiledRoutesCache;
}

export const EMPTY_CHILDREN = new Map<string, TrieNode>();
export const EMPTY_HANDLERS = new Map<HttpMethod, HandlerEntry>();
export const EMPTY_MIDDLEWARE: Middleware[] = [];

// Monomorphic node factory so hot-path TrieNode instances share one V8/JSC hidden class.
function makeNode(
  segment: string,
  type: NodeType,
  children: Map<string, TrieNode>,
  handlers: Map<HttpMethod, HandlerEntry>,
  depthMask: number,
  flags: number
): TrieNode {
  return {
    segment,
    type,
    children,
    _k: undefined,
    _c: undefined,
    _s: undefined,
    paramName: undefined,
    constraintValidator: undefined,
    handlers,
    getEntry: undefined,
    _h: undefined,
    postEntry: undefined,
    wildcardChild: undefined,
    paramChild: undefined,
    constrainedParamChildren: undefined,
    depthMask,
    _f: flags,
  };
}

export function createNode(segment: string, type: NodeType = NodeType.STATIC, depthMask = -1): TrieNode {
  return makeNode(segment, type, new Map(), new Map(), depthMask, FLAG_ALIAS | FLAG_DYN | FLAG_STATIC);
}

export function createInternalNode(segment: string, type: NodeType = NodeType.STATIC, depthMask = 0): TrieNode {
  return makeNode(segment, type, EMPTY_CHILDREN, EMPTY_HANDLERS, depthMask, 0);
}

export function clearNode(node: TrieNode): void {
  if (node.children !== EMPTY_CHILDREN) node.children.clear();
  if (node.handlers !== EMPTY_HANDLERS) node.handlers.clear();
  node._k = node._c = node._s = node.getEntry = node._h = node.postEntry = undefined;
  node.paramChild = node.constrainedParamChildren = node.constrainedParamMap = node.wildcardChild = undefined;
  node.depthMask = -1;
  node._f = 0;
}

export function resolveRouterOptions(options: RouterOptions): Required<RouterOptions> {
  return {
    prefix: options.prefix ?? '',
    caseSensitive: options.caseSensitive ?? false,
    strict: options.strict ?? false,
    decode: options.decode ?? true,
    captureOrigins: options.captureOrigins ?? false,
  };
}

export function createRouterState(
  root: TrieNode,
  opts: Required<RouterOptions>,
  staticRoutes: StaticRouteMap,
  routerMiddleware: Middleware[]
): MatchState {
  return {
    root,
    staticRoutes,
    staticGet: new Map<string, HandlerEntry>(),
    staticHead: new Map<string, HandlerEntry>(),
    staticPost: new Map<string, HandlerEntry>(),
    hasParamRoutes: false,
    caseSensitive: opts.caseSensitive,
    strict: opts.strict,
    decode: opts.decode,
    routerMiddleware,
    maxDepth: 0,
    version: 0,
    routeIds: createRouteIdTable(),
  };
}

export function parseSegments(path: string, caseSensitive = true): ParsedSegment[] {
  const normalized = path.startsWith('/') ? path.slice(1) : path;
  if (normalized === '') return [];
  const segments: ParsedSegment[] = [];
  for (const part of normalized.split('/')) {
    if (part.startsWith(':')) {
      segments.push({ segment: part, type: NodeType.PARAM, paramName: parseParamSegment(part, path).name });
    } else if (part === '*') {
      segments.push({ segment: '*', type: NodeType.WILDCARD });
      break;
    } else {
      segments.push({ segment: caseSensitive ? part : part.toLowerCase(), type: NodeType.STATIC });
    }
  }
  return segments;
}

export function precedenceOf(entry: HandlerEntry): PrecedenceKey {
  if (entry.precedence !== undefined) return entry.precedence;
  const ranks = entry.routePattern
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => (s.startsWith(':') ? (s.includes('<') ? 1 : 2) : s === '*' || s === '**' ? 3 : 0));
  return (entry.precedence = {
    ranks,
    routeId: entry.routeId,
    wildcard: ranks.length > 0 && ranks[ranks.length - 1] === 3,
  });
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

export function getMethodEntry(node: TrieNode, method: HttpMethod): HandlerEntry | undefined {
  if (method === 'GET') return node.getEntry ?? node.handlers.get(method);
  if (method === 'POST') return node.postEntry ?? node.handlers.get(method);
  if (method === 'HEAD') return node._h ?? node.handlers.get(method);
  return node.handlers.get(method);
}

function isTrailingMismatch(strict: boolean, pathTrailing: boolean, entry: HandlerEntry): boolean {
  return (
    strict &&
    entry.isWildcard !== true &&
    pathTrailing !== (entry.routePattern.length > 1 && entry.routePattern.endsWith('/'))
  );
}

function lookupStaticChild(node: TrieNode, path: string, s: number, e: number): TrieNode | undefined {
  const sk = node._k;
  if (sk !== undefined) return e - s === sk.length && path.startsWith(sk, s) ? node._c : undefined;
  const ss = node._s;
  if (ss !== undefined) {
    const len = e - s;
    for (let i = 0; i < ss.length; i += 2) {
      const k = ss[i] as string;
      if (len === k.length && path.startsWith(k, s)) return ss[i + 1] as TrieNode;
    }
    return undefined;
  }
  return node.children.size > 0 ? node.children.get(path.slice(s, e)) : undefined;
}

// Synchronous reusable scratch buffers (zero per-request heap allocation).
const btNodes: TrieNode[] = [];
const btCursor: number[] = [];
const btStage: number[] = [];
const btCIdx: number[] = [];
const btPTop: number[] = [];
const btMask: number[] = [];
const btScanned: number[] = [];
const btDecoded: (string | undefined)[] = [];

const pNames: string[] = [];
const pStarts: number[] = [];
const pEnds: number[] = [];
const pVals: (string | undefined)[] = [];

function pushBt(
  top: number,
  node: TrieNode,
  cursor: number,
  stage: number,
  cIdx: number,
  pTop: number,
  mask: number,
  scanned: number,
  decoded: string | undefined
): number {
  btNodes[top] = node;
  btCursor[top] = cursor;
  btStage[top] = stage;
  btCIdx[top] = cIdx;
  btPTop[top] = pTop;
  btMask[top] = mask;
  btScanned[top] = scanned;
  btDecoded[top] = decoded;
  return top + 1;
}

function resolveParamVal(idx: number, valuePath: string, decodeVals: boolean): string {
  const cached = pVals[idx];
  if (cached !== undefined) return cached;
  const raw = valuePath.slice(pStarts[idx], pEnds[idx]);
  return decodeVals ? decodeParam(raw, true) : raw;
}

function buildParams(count: number, valuePath: string, decodeVals: boolean): Record<string, string> {
  if (count === 0) return EMPTY_PARAMS;
  if (count === 1) return createParam1(pNames[0]!, resolveParamVal(0, valuePath, decodeVals));
  if (count === 2) {
    return createParam2(
      pNames[0]!,
      resolveParamVal(0, valuePath, decodeVals),
      pNames[1]!,
      resolveParamVal(1, valuePath, decodeVals)
    );
  }
  const params = createEmptyParamRecord();
  for (let i = 0; i < count; i++) params[pNames[i]!] = resolveParamVal(i, valuePath, decodeVals);
  return params;
}

function snapshotParams(count: number, valuePath: string, decodeVals: boolean): [string[], string[]] {
  const names = new Array<string>(count);
  const vals = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    names[i] = pNames[i]!;
    vals[i] = resolveParamVal(i, valuePath, decodeVals);
  }
  return [names, vals];
}

// Optimistic O(depth) straight-line descent (zero backtrack writes on 99.9% of requests).
function matchTrieDirect(
  root: TrieNode,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  method: HttpMethod,
  decodeVals: boolean,
  strict: boolean,
  skipStaticLeaf: boolean,
  ctx: Context
): HandlerEntry | null {
  let node: TrieNode = root;
  let hadAlt = false;
  let pCount = 0;
  let completed = true;

  for (let depth = 0; depth < segCount; depth++) {
    const rem = segCount - depth - 1;
    const remMask = rem < 28 ? (1 << rem) | BIT_WILDCARD : BIT_WILDCARD | BIT_DEEP;
    const s = SEG_STARTS[depth]!;
    const e = SEG_ENDS[depth]!;
    const flags = node._f ?? FLAG_DYN | FLAG_STATIC;

    if ((flags & FLAG_STATIC) !== 0) {
      const sc = lookupStaticChild(node, lookupPath, s, e);
      if (sc !== undefined && ((sc.depthMask ?? -1) & remMask) !== 0) {
        if ((flags & FLAG_DYN) !== 0) hadAlt = true;
        node = sc;
        continue;
      }
    }

    if ((flags & FLAG_DYN) !== 0) {
      const constrained = node.constrainedParamChildren;
      let decodedVal: string | undefined;
      if (constrained !== undefined) {
        if (constrained.length > 1) {
          hadAlt = true;
          completed = false;
          break;
        }
        const child = constrained[0]!;
        if (((child.depthMask ?? -1) & remMask) !== 0) {
          const raw = valuePath.slice(s, e);
          decodedVal = decodeVals ? decodeParam(raw, true) : raw;
          if (
            child.paramName !== undefined &&
            (child.constraintValidator === undefined || child.constraintValidator(decodedVal))
          ) {
            if (node.paramChild !== undefined || node.wildcardChild !== undefined) hadAlt = true;
            pNames[pCount] = child.paramName;
            pVals[pCount++] = decodedVal;
            node = child;
            continue;
          }
        }
      }

      const pc = node.paramChild;
      if (pc !== undefined && ((pc.depthMask ?? -1) & remMask) !== 0 && pc.paramName !== undefined) {
        if (node.wildcardChild !== undefined) hadAlt = true;
        pNames[pCount] = pc.paramName;
        pStarts[pCount] = s;
        pEnds[pCount] = e;
        pVals[pCount++] = decodedVal;
        node = pc;
        continue;
      }

      const wc = node.wildcardChild;
      if (wc !== undefined) {
        const entry = getMethodEntry(wc, method);
        if (entry !== undefined) {
          pNames[pCount] = '*';
          pStarts[pCount] = s;
          pEnds[pCount] = valuePath.length;
          pVals[pCount] = undefined;
          ctx.params = buildParams(pCount + 1, valuePath, decodeVals);
          return entry;
        }
      }
    }

    completed = false;
    break;
  }

  if (completed) {
    const entry = skipStaticLeaf && pCount === 0 ? undefined : getMethodEntry(node, method);
    if (entry !== undefined && !isTrailingMismatch(strict, false, entry)) {
      ctx.params = buildParams(pCount, valuePath, decodeVals);
      return entry;
    }
  }

  return hadAlt
    ? matchTrieGeneral(root, lookupPath, valuePath, segCount, method, decodeVals, false, strict, skipStaticLeaf, ctx)
    : null;
}

// Unified iterative backtracking trie descent for indexed (segCount >= 0) and streaming (segCount < 0) paths.
function matchTrieGeneral(
  root: TrieNode,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  method: HttpMethod,
  decodeVals: boolean,
  foldSegments: boolean,
  strict: boolean,
  skipStaticLeaf: boolean,
  ctx: Context
): HandlerEntry | null {
  const indexed = segCount >= 0;
  const pathLen = valuePath.length;
  const pathTrailing = !indexed && strict && pathLen > 1 && valuePath.charCodeAt(pathLen - 1) === 0x2f;

  let node: TrieNode = root;
  let cursor = indexed ? 0 : 1;
  let stage = 0;
  let cIdx = 0;
  let pTop = 0;
  let btTop = 0;
  let validMask = 0;
  let scannedTo = -1;
  let cachedDecoded: string | undefined;

  let collectBest = false;
  let bestEntry: HandlerEntry | null = null;
  let bestKey: PrecedenceKey | null = null;
  let bestNames: string[] | null = null;
  let bestVals: string[] | null = null;

  for (;;) {
    let s = 0;
    let e = 0;
    let nextCursor = 0;
    let isTerminal = false;
    let remMask = -1;

    if (indexed) {
      if (cursor === segCount) {
        isTerminal = true;
      } else {
        s = SEG_STARTS[cursor]!;
        e = SEG_ENDS[cursor]!;
        nextCursor = cursor + 1;
        const rem = segCount - cursor - 1;
        remMask = rem < 28 ? (1 << rem) | BIT_WILDCARD : BIT_WILDCARD | BIT_DEEP;
      }
    } else if (cursor >= pathLen) {
      isTerminal = true;
    } else {
      const slash = valuePath.indexOf('/', cursor);
      s = cursor;
      e = slash === -1 ? pathLen : slash;
      nextCursor = slash === -1 ? pathLen : slash + 1;
      if (e === s) isTerminal = true;
    }

    if (isTerminal) {
      const entry = skipStaticLeaf && pTop === 0 ? undefined : getMethodEntry(node, method);
      if (entry !== undefined && !isTrailingMismatch(strict, pathTrailing, entry)) {
        if (!collectBest) {
          ctx.params = buildParams(pTop, valuePath, decodeVals);
          return entry;
        }
        const key = precedenceOf(entry);
        if (bestEntry === null || comparePrecedenceKeys(key, bestKey!) < 0) {
          bestEntry = entry;
          bestKey = key;
          [bestNames, bestVals] = snapshotParams(pTop, valuePath, decodeVals);
        }
      }
    } else {
      let descended: TrieNode | undefined;
      if (stage === 0) {
        let sc: TrieNode | undefined;
        if (indexed || !foldSegments) {
          sc = lookupStaticChild(node, indexed ? lookupPath : valuePath, s, e);
        } else if (node._k !== undefined || node.children.size > 0) {
          const folded = foldSegment(valuePath.slice(s, e), true);
          sc = node._k !== undefined ? (folded === node._k ? node._c : undefined) : node.children.get(folded);
        }
        if (sc !== undefined && (!indexed || ((sc.depthMask ?? -1) & remMask) !== 0)) {
          if (node.constrainedParamChildren !== undefined || node.paramChild !== undefined || node.wildcardChild !== undefined) {
            btTop = pushBt(btTop, node, cursor, 1, 0, pTop, 0, -1, undefined);
          }
          descended = sc;
        } else {
          stage = 1;
        }
      }

      if (descended === undefined && stage === 1) {
        const constrained = node.constrainedParamChildren;
        if (constrained !== undefined && cIdx < constrained.length) {
          const decoded =
            cachedDecoded ??
            (cachedDecoded = decodeVals ? decodeParam(valuePath.slice(s, e), true) : valuePath.slice(s, e));
          let chosenIdx = -1;
          if (cIdx === 0 && constrained.length > 1 && !collectBest) {
            let firstValid = -1;
            validMask = 0;
            scannedTo = -1;
            for (let i = 0; i < constrained.length; i++) {
              scannedTo = i;
              const child = constrained[i]!;
              if (
                (!indexed || ((child.depthMask ?? -1) & remMask) !== 0) &&
                (child.constraintValidator === undefined || child.constraintValidator(decoded))
              ) {
                if (i < 31) validMask |= 1 << i;
                if (firstValid === -1) firstValid = i;
                else {
                  collectBest = true;
                  break;
                }
              }
            }
            chosenIdx = firstValid;
            cIdx = firstValid === -1 ? constrained.length : firstValid + 1;
          } else {
            while (cIdx < constrained.length) {
              const idx = cIdx++;
              const child = constrained[idx]!;
              if (idx <= scannedTo && idx < 31) {
                if ((validMask & (1 << idx)) === 0) continue;
              } else if (
                (indexed && ((child.depthMask ?? -1) & remMask) === 0) ||
                (child.constraintValidator !== undefined && !child.constraintValidator(decoded))
              ) {
                continue;
              }
              chosenIdx = idx;
              break;
            }
          }
          if (chosenIdx !== -1) {
            const child = constrained[chosenIdx]!;
            if (child.paramName !== undefined) {
              if (cIdx < constrained.length || node.paramChild !== undefined || node.wildcardChild !== undefined) {
                btTop = pushBt(
                  btTop,
                  node,
                  cursor,
                  cIdx < constrained.length ? 1 : 2,
                  cIdx,
                  pTop,
                  validMask,
                  scannedTo,
                  decoded
                );
              }
              pNames[pTop] = child.paramName;
              pVals[pTop++] = decoded;
              descended = child;
            }
          }
        }
        if (descended === undefined) stage = 2;
      }

      if (descended === undefined && stage === 2) {
        const pc = node.paramChild;
        if (pc !== undefined && (!indexed || ((pc.depthMask ?? -1) & remMask) !== 0) && pc.paramName !== undefined) {
          if (node.wildcardChild !== undefined) {
            btTop = pushBt(btTop, node, cursor, 3, 0, pTop, 0, -1, undefined);
          }
          pNames[pTop] = pc.paramName;
          pStarts[pTop] = s;
          pEnds[pTop] = e;
          pVals[pTop++] = cachedDecoded;
          descended = pc;
        } else {
          stage = 3;
        }
      }

      if (descended !== undefined) {
        node = descended;
        cursor = nextCursor;
        stage = 0;
        cIdx = 0;
        validMask = 0;
        scannedTo = -1;
        cachedDecoded = undefined;
        continue;
      }

      const wc = node.wildcardChild;
      if (wc !== undefined) {
        const entry = getMethodEntry(wc, method);
        if (entry !== undefined) {
          pNames[pTop] = '*';
          pStarts[pTop] = s;
          pEnds[pTop] = pathLen;
          pVals[pTop] = undefined;
          if (!collectBest) {
            ctx.params = buildParams(pTop + 1, valuePath, decodeVals);
            return entry;
          }
          const key = precedenceOf(entry);
          if (bestEntry === null || comparePrecedenceKeys(key, bestKey!) < 0) {
            bestEntry = entry;
            bestKey = key;
            [bestNames, bestVals] = snapshotParams(pTop + 1, valuePath, decodeVals);
          }
        }
      }
    }

    if (btTop === 0) break;
    btTop--;
    node = btNodes[btTop]!;
    cursor = btCursor[btTop]!;
    stage = btStage[btTop]!;
    cIdx = btCIdx[btTop]!;
    pTop = btPTop[btTop]!;
    validMask = btMask[btTop]!;
    scannedTo = btScanned[btTop]!;
    cachedDecoded = btDecoded[btTop];
  }

  if (bestEntry !== null && bestNames !== null && bestVals !== null) {
    const count = bestNames.length;
    if (count === 0) ctx.params = EMPTY_PARAMS;
    else if (count === 1) ctx.params = createParam1(bestNames[0]!, bestVals[0]!);
    else if (count === 2) ctx.params = createParam2(bestNames[0]!, bestVals[0]!, bestNames[1]!, bestVals[1]!);
    else {
      const params = createEmptyParamRecord();
      for (let i = 0; i < count; i++) params[bestNames[i]!] = bestVals[i]!;
      ctx.params = params;
    }
    return bestEntry;
  }
  return null;
}

export function lookupStaticEntry(
  state: MatchState,
  method: HttpMethod,
  key: string
): HandlerEntry | undefined {
  return (
    method === 'GET'
      ? state.staticGet
      : method === 'POST'
        ? state.staticPost
        : method === 'HEAD'
          ? state.staticHead ?? state.staticRoutes.get(method)
          : state.staticRoutes.get(method)
  )?.get(key);
}

export function matchDynamicEntry(
  state: MatchState,
  method: HttpMethod,
  lookupPath: string,
  valuePath: string,
  segCount: number,
  flags: number,
  ctx: Context
): HandlerEntry | null {
  const decodeVals = state.decode && (flags & 2) !== 0;
  return segCount >= 0 && lookupPath.length === valuePath.length
    ? matchTrieDirect(state.root, lookupPath, valuePath, segCount, method, decodeVals, state.strict, (flags & 4) !== 0, ctx)
    : matchTrieGeneral(state.root, lookupPath, valuePath, -1, method, decodeVals, (flags & 1) !== 0, state.strict, false, ctx);
}

const MATCH_SLOT = { params: EMPTY_PARAMS } as Context;

export function resolveMatch(
  state: MatchState,
  hasParamRoutes: boolean,
  method: HttpMethod,
  rawPath: string,
  canonical?: CanonicalPaths
): RouteMatch | null {
  let lookupPath: string;
  let valuePath: string;
  let segCount = -1;

  if (canonical !== undefined) {
    lookupPath = canonical.path;
    valuePath = canonical.valuePath;
  } else {
    const qIdx = rawPath.indexOf('?');
    const path = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
    const packed =
      CLASSIFY_SLOT.path === path && CLASSIFY_SLOT.cs === state.caseSensitive
        ? CLASSIFY_SLOT.packed
        : classifyAndSplit(path, state.caseSensitive);
    const cls = packed & 3;
    if (cls !== 0) {
      lookupPath = cls === 2 ? path.toLowerCase() : path;
      valuePath = path;
      segCount = packed >>> 2;
    } else {
      const c = canonicalizePath(path, state.caseSensitive, state.strict);
      if (c.rejected) return null;
      lookupPath = c.path;
      valuePath = c.valuePath;
    }
  }
  if (segCount < 0 && lookupPath.length === valuePath.length) segCount = splitCanonicalSegments(lookupPath);

  const staticKey =
    !state.strict && lookupPath.length > 1 && lookupPath.charCodeAt(lookupPath.length - 1) === 0x2f
      ? lookupPath.slice(0, -1)
      : lookupPath;
  const staticEntry = lookupStaticEntry(state, method, staticKey);
  if (staticEntry !== undefined) {
    return {
      handler: staticEntry.handler,
      params: EMPTY_PARAMS,
      middleware: state.routerMiddleware,
      routeId: staticEntry.routeId,
      routePattern: staticEntry.routePattern,
    };
  }
  if (!hasParamRoutes) return null;

  MATCH_SLOT.params = EMPTY_PARAMS;
  const flags = (valuePath !== lookupPath ? 1 : 0) | (state.decode && valuePath.includes('%') ? 2 : 0);
  const entry = matchDynamicEntry(state, method, lookupPath, valuePath, segCount, flags, MATCH_SLOT);
  return entry === null
    ? null
    : {
        handler: entry.handler,
        params: MATCH_SLOT.params,
        middleware: state.routerMiddleware,
        routeId: entry.routeId,
        routePattern: entry.routePattern,
      };
}

// --- Iterative findNode & findAllowedRouteInfo ---

export interface AllowedRouteInfo {
  readonly allowed: HttpMethod[];
  readonly acceptQuery: readonly string[] | undefined;
}

const EMPTY_ALLOWED_INFO: AllowedRouteInfo = { allowed: [], acceptQuery: undefined };

const findNodes: TrieNode[] = [];
const findPos: number[] = [];
const findIdx: number[] = [];

function splitNonEmptySegments(collapsed: string): string[] {
  if (collapsed === '/' || collapsed.length === 0) return [];
  const segs: string[] = [];
  let start = collapsed.charCodeAt(0) === 0x2f ? 1 : 0;
  while (start < collapsed.length) {
    const slash = collapsed.indexOf('/', start);
    if (slash === -1) {
      segs.push(collapsed.slice(start));
      break;
    }
    if (slash > start) segs.push(collapsed.slice(start, slash));
    start = slash + 1;
  }
  return segs;
}

function walkFindIterative(
  root: TrieNode,
  path: string,
  startPos: number,
  decode: boolean,
  valueSegs: readonly string[] | undefined,
  visit: (node: TrieNode) => boolean
): void {
  const pathLen = path.length;
  let top = 0;
  findNodes[top] = root;
  findPos[top] = startPos;
  findIdx[top++] = 0;

  while (top > 0) {
    top--;
    const node = findNodes[top]!;
    const pos = findPos[top]!;
    const idx = findIdx[top]!;

    if (pos < 0 || pos >= pathLen) {
      if (visit(node)) return;
      continue;
    }
    const slashPos = path.indexOf('/', pos);
    const segEnd = slashPos === -1 ? pathLen : slashPos;
    if (segEnd === pos) {
      if (visit(node)) return;
      continue;
    }
    const nextPos = slashPos === -1 ? pathLen : slashPos + 1;
    if (node.wildcardChild !== undefined) {
      findNodes[top] = node.wildcardChild;
      findPos[top] = -1;
      findIdx[top++] = idx + 1;
    }
    if (node.paramChild !== undefined) {
      findNodes[top] = node.paramChild;
      findPos[top] = nextPos;
      findIdx[top++] = idx + 1;
    }
    const constrained = node.constrainedParamChildren;
    if (constrained !== undefined) {
      const decoded = decodeParam(valueSegs !== undefined ? valueSegs[idx]! : path.slice(pos, segEnd), decode);
      for (let i = constrained.length - 1; i >= 0; i--) {
        const child = constrained[i]!;
        if (child.constraintValidator !== undefined && !child.constraintValidator(decoded)) continue;
        findNodes[top] = child;
        findPos[top] = nextPos;
        findIdx[top++] = idx + 1;
      }
    }
    const sc = lookupStaticChild(node, path, pos, segEnd);
    if (sc !== undefined) {
      findNodes[top] = sc;
      findPos[top] = nextPos;
      findIdx[top++] = idx + 1;
    }
  }
}

export function findNode(
  root: TrieNode,
  path: string,
  startPos: number,
  decode = true,
  valueSegs?: readonly string[]
): TrieNode | null {
  let found: TrieNode | null = null;
  walkFindIterative(root, path, startPos, decode, valueSegs, (node) => {
    found = node;
    return true;
  });
  return found;
}

export function findAllowedRouteInfo(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean,
  decode = true
): AllowedRouteInfo {
  const packed =
    CLASSIFY_SLOT.path === path && CLASSIFY_SLOT.cs === caseSensitive
      ? CLASSIFY_SLOT.packed
      : classifyAndSplit(path, caseSensitive);
  const cls = packed & 3;

  let normalized: string;
  let valueSegs: string[] | undefined;
  let requestTrailing = false;

  if (cls !== 0) {
    normalized = cls === 2 ? path.toLowerCase() : path;
    if (cls === 2) valueSegs = splitNonEmptySegments(path);
  } else {
    if (mayHaveDotSegment(path) && hasDotSegment(path)) return EMPTY_ALLOWED_INFO;
    const collapsed = collapseAndStrip(path, strict);
    const caseStable = caseSensitive || isProvablyLowerAscii(collapsed);
    normalized = caseStable ? collapsed : collapsed.toLowerCase();
    requestTrailing = normalized.length > 1 && normalized.charCodeAt(normalized.length - 1) === 0x2f;
    if (!caseStable) valueSegs = splitNonEmptySegments(collapsed);
  }

  if (
    root.paramChild === undefined &&
    root.constrainedParamChildren === undefined &&
    root.wildcardChild === undefined
  ) {
    const slashIdx = normalized.indexOf('/', 1);
    const firstEnd = slashIdx === -1 ? normalized.length : slashIdx;
    if (firstEnd <= 1) {
      if (root.handlers.size === 0 && root.getEntry === undefined && root.postEntry === undefined && root._h === undefined) {
        return EMPTY_ALLOWED_INFO;
      }
    } else if (lookupStaticChild(root, normalized, 1, firstEnd) === undefined) {
      return EMPTY_ALLOWED_INFO;
    }
  }

  const allowed: HttpMethod[] = [];
  let seenMask = 0;
  let seenOther: Set<HttpMethod> | undefined;
  let acceptQuery: readonly string[] | undefined;
  let bestAcceptKey: PrecedenceKey | null = null;

  const recordMethod = (method: HttpMethod, entry: HandlerEntry): void => {
    if (strict && isTrailingMismatch(true, requestTrailing, entry)) return;
    const mId = methodToId(method);
    if (mId >= 0) {
      const bit = 1 << mId;
      if ((seenMask & bit) === 0) {
        seenMask |= bit;
        allowed.push(method);
      }
    } else {
      const set = (seenOther ??= new Set<HttpMethod>());
      if (!set.has(method)) {
        set.add(method);
        allowed.push(method);
      }
    }
  };

  walkFindIterative(root, normalized, 1, decode, valueSegs, (node) => {
    if (node.handlers.size > 0) {
      for (const [method, entry] of node.handlers) recordMethod(method, entry);
      const queryEntry = node.handlers.get('QUERY');
      const candidate = queryEntry?.metadata?.acceptQuery;
      if (candidate !== undefined) {
        const key = precedenceOf(queryEntry!);
        if (bestAcceptKey === null || comparePrecedenceKeys(key, bestAcceptKey) < 0) {
          bestAcceptKey = key;
          acceptQuery = candidate;
        }
      }
    } else {
      if (node.getEntry !== undefined) recordMethod('GET', node.getEntry);
      if (node._h !== undefined) recordMethod('HEAD', node._h);
      if (node.postEntry !== undefined) recordMethod('POST', node.postEntry);
    }
    return false;
  });

  return allowed.length === 0 ? EMPTY_ALLOWED_INFO : { allowed, acceptQuery };
}

export function findAllowedMethods(
  path: string,
  root: TrieNode,
  caseSensitive: boolean,
  strict: boolean,
  decode = true
): HttpMethod[] {
  return findAllowedRouteInfo(path, root, caseSensitive, strict, decode).allowed;
}

// --- Compiled Route IR & CompiledMatcher ---

type CanonicalPathCarrier = Context & {
  _canonicalValuePath?: string;
  _canonicalForPath?: string;
  _publishedCanonicalPath?: string;
};

const EMPTY_ALLOWED: AllowedMethodsResult = { allowed: [], allowHeader: '' };
const EMPTY_PARAM_DESCRIPTORS: readonly ParamDescriptorIR[] = [];

function stripQuery(raw: string): string {
  const qIdx = raw.indexOf('?');
  return qIdx === -1 ? raw : raw.slice(0, qIdx);
}

function buildMiddlewareStages(
  middleware: readonly Middleware[],
  target: StageIR[],
  initialHasOnion: boolean
): boolean {
  let hasOnion = initialHasOnion;
  let index = target.length;
  for (const fn of middleware) {
    const stage = toStageIR(fn, index++);
    if (stage.kind === StageKind.ONION) hasOnion = true;
    target.push(stage);
  }
  return hasOnion;
}

interface CompileWalkCtx {
  readonly routes: CompiledRouteIR[];
  readonly baseStages: StageIR[];
  readonly baseHasOnion: boolean;
  readonly hasBase: boolean;
  readonly segs: (string | null)[];
  lastFn: Middleware | undefined;
  lastEff: number;
  lastStages: StageIR[] | undefined;
  lastHasOnion: boolean;
}

function pushCompiledRoute(
  c: CompileWalkCtx,
  method: HttpMethod,
  entry: HandlerEntry,
  staticSegments: (string | null)[],
  allowHeader: string,
  acceptQuery: readonly string[] | undefined,
  reuseLast: boolean
): void {
  let stages: StageIR[];
  let hasOnion: boolean;
  if (reuseLast && c.lastStages !== undefined) {
    stages = c.lastStages;
    hasOnion = c.lastHasOnion;
  } else {
    const fn = entry.handler;
    const eff = fn === c.lastFn ? c.lastEff : (c.lastEff = classifyStageEffects((c.lastFn = fn)));
    const handlerStage: StageIR =
      eff !== 0
        ? { kind: StageKind.HANDLER, name: fn.name || 'handler', fn, effects: eff }
        : { kind: StageKind.HANDLER, name: fn.name || 'handler', fn };
    if (!c.hasBase && entry.middleware.length === 0) {
      stages = [handlerStage];
      hasOnion = false;
    } else {
      stages = c.baseStages.slice();
      hasOnion =
        entry.middleware.length > 0
          ? buildMiddlewareStages(entry.middleware, stages, c.baseHasOnion)
          : c.baseHasOnion;
      stages.push(handlerStage);
    }
    c.lastStages = stages;
    c.lastHasOnion = hasOnion;
  }
  const params = entry.params ?? EMPTY_PARAM_DESCRIPTORS;
  const isWildcard = entry.isWildcard === true;
  const caps =
    (params.length > 0 || isWildcard ? RouteCaps.NEEDS_PARAMS : 0) |
    (hasOnion ? RouteCaps.HAS_ONION_WRAPPER : 0);

  const route: CompiledRouteIR = {
    id: entry.routeId,
    method,
    pattern: entry.routePattern,
    staticSegments,
    params,
    isWildcard,
    allowHeader,
    caps,
    executionTier: hasOnion ? 'tier1-onion' : 'route-first-lean',
    stages,
    handler: entry.handler,
    autoHead: entry.autoHead,
  };
  if (entry.mountPrefix !== undefined) (route as { mountPrefix?: string }).mountPrefix = entry.mountPrefix;
  if (entry.mountOrdinal !== undefined) (route as { mountOrdinal?: number }).mountOrdinal = entry.mountOrdinal;
  if (acceptQuery !== undefined) (route as { acceptQuery?: CompiledRouteIR['acceptQuery'] }).acceptQuery = acceptQuery;
  if (entry.metadata !== undefined) (route as { metadata?: CompiledRouteIR['metadata'] }).metadata = entry.metadata;
  if (entry.origin !== undefined) (route as { origin?: CompiledRouteIR['origin'] }).origin = entry.origin;
  if (entry.groupPrefix !== undefined) (route as { groupPrefix?: string }).groupPrefix = entry.groupPrefix;
  if (entry.isAnyMethod) (route as { isAnyMethod?: boolean }).isAnyMethod = true;
  c.routes.push(route);
}

const PHASE_EMIT = 0;
const PHASE_STATIC_CHILDREN = 1;
const PHASE_SINGLE_CHILD = 2;
const PHASE_CONSTRAINED = 3;
const PHASE_PARAM = 4;
const PHASE_WILDCARD = 5;
const PHASE_EXIT = 6;

interface CompileWalkFrame {
  node: TrieNode;
  phase: number;
  idx: number;
  iter: Iterator<[string, TrieNode]> | undefined;
  visited: Set<TrieNode> | undefined;
  pushedSeg: boolean;
}

function emitNodeRoutes(node: TrieNode, c: CompileWalkCtx): void {
  const segs = c.segs;
  if (node.handlers.size > 0) {
    let allowHeader = '';
    for (const key of node.handlers.keys()) allowHeader = allowHeader === '' ? key : `${allowHeader}, ${key}`;
    const acceptQuery = node.handlers.get('QUERY')?.metadata?.acceptQuery;
    const staticSegments = segs.slice();
    let hasGet = false;
    for (const [method, entry] of node.handlers) {
      pushCompiledRoute(c, method, entry, staticSegments, allowHeader, acceptQuery, entry.autoHead && entry.autoHeadSource !== undefined && hasGet);
      if (method === 'GET') hasGet = true;
    }
  } else {
    const g = node.getEntry;
    const h = node._h;
    const p = node.postEntry;
    if (g !== undefined || h !== undefined || p !== undefined) {
      const allowHeader =
        g && h && !p
          ? 'GET, HEAD'
          : p && !g && !h
            ? 'POST'
            : g && h && p
              ? 'GET, HEAD, POST'
              : `${g ? 'GET' : ''}${g && (h || p) ? ', ' : ''}${h ? 'HEAD' : ''}${h && p ? ', ' : ''}${p ? 'POST' : ''}`;
      const staticSegments = segs.slice();
      if (g !== undefined) pushCompiledRoute(c, 'GET', g, staticSegments, allowHeader, undefined, false);
      if (h !== undefined) pushCompiledRoute(c, 'HEAD', h, staticSegments, allowHeader, undefined, h.autoHead && h.autoHeadSource === g);
      if (p !== undefined) pushCompiledRoute(c, 'POST', p, staticSegments, allowHeader, undefined, false);
    }
  }
}

function walkCompile(root: TrieNode, c: CompileWalkCtx): void {
  const segs = c.segs;
  const stack: CompileWalkFrame[] = [
    { node: root, phase: PHASE_EMIT, idx: 0, iter: undefined, visited: undefined, pushedSeg: false },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const node = frame.node;
    switch (frame.phase) {
      case PHASE_EMIT: {
        emitNodeRoutes(node, c);
        frame.phase = PHASE_STATIC_CHILDREN;
        break;
      }
      case PHASE_STATIC_CHILDREN: {
        if (node.children.size === 0) {
          frame.phase = PHASE_SINGLE_CHILD;
          break;
        }
        if (frame.iter === undefined) {
          frame.iter = node.children[Symbol.iterator]();
          if (
            node.children.size > 1 &&
            (node._f === undefined || (node._f & FLAG_ALIAS) !== 0)
          ) {
            frame.visited = new Set<TrieNode>();
          }
        }
        let advanced = false;
        while (!advanced) {
          const step = frame.iter.next();
          if (step.done === true) {
            frame.iter = undefined;
            frame.phase = PHASE_CONSTRAINED;
            advanced = true;
            break;
          }
          const child = step.value[1];
          if (frame.visited !== undefined) {
            if (frame.visited.has(child)) continue;
            frame.visited.add(child);
          }
          segs.push(child.segment);
          stack.push({
            node: child,
            phase: PHASE_EMIT,
            idx: 0,
            iter: undefined,
            visited: undefined,
            pushedSeg: true,
          });
          advanced = true;
        }
        break;
      }
      case PHASE_SINGLE_CHILD: {
        frame.phase = PHASE_CONSTRAINED;
        const single = node._c;
        if (single !== undefined) {
          segs.push(single.segment);
          stack.push({
            node: single,
            phase: PHASE_EMIT,
            idx: 0,
            iter: undefined,
            visited: undefined,
            pushedSeg: true,
          });
        }
        break;
      }
      case PHASE_CONSTRAINED: {
        const constrained = node.constrainedParamChildren;
        if (constrained === undefined) {
          frame.phase = PHASE_PARAM;
          break;
        }
        if (frame.idx < constrained.length) {
          const child = constrained[frame.idx]!;
          frame.idx += 1;
          segs.push(null);
          stack.push({
            node: child,
            phase: PHASE_EMIT,
            idx: 0,
            iter: undefined,
            visited: undefined,
            pushedSeg: true,
          });
          break;
        }
        frame.phase = PHASE_PARAM;
        break;
      }
      case PHASE_PARAM: {
        frame.phase = PHASE_WILDCARD;
        const param = node.paramChild;
        if (param !== undefined) {
          segs.push(null);
          stack.push({
            node: param,
            phase: PHASE_EMIT,
            idx: 0,
            iter: undefined,
            visited: undefined,
            pushedSeg: true,
          });
        }
        break;
      }
      case PHASE_WILDCARD: {
        frame.phase = PHASE_EXIT;
        const wildcard = node.wildcardChild;
        if (wildcard !== undefined) {
          segs.push(null);
          stack.push({
            node: wildcard,
            phase: PHASE_EMIT,
            idx: 0,
            iter: undefined,
            visited: undefined,
            pushedSeg: true,
          });
        }
        break;
      }
      default: {
        stack.pop();
        if (frame.pushedSeg) segs.pop();
        break;
      }
    }
  }
}

export function buildCompiledRoutes(
  root: TrieNode,
  routerMiddleware: readonly Middleware[]
): CompiledRouteIR[] {
  const baseStages: StageIR[] = [];
  const baseHasOnion =
    routerMiddleware.length > 0 ? buildMiddlewareStages(routerMiddleware, baseStages, false) : false;
  const ctx: CompileWalkCtx = {
    routes: [],
    baseStages,
    baseHasOnion,
    hasBase: baseStages.length > 0,
    segs: [],
    lastFn: undefined,
    lastEff: 0,
    lastStages: undefined,
    lastHasOnion: false,
  };
  walkCompile(root, ctx);
  return ctx.routes;
}

export function createCompiledMatcher(
  state: MatchState,
  routes?: readonly CompiledRouteIR[]
): CompiledMatcher {
  const compiledRoutes = routes ?? buildCompiledRoutes(state.root, state.routerMiddleware);
  const routeById: (CompiledRouteIR | undefined)[] = [];
  let overflowByKey: Map<string, CompiledRouteIR> | undefined;
  for (const r of compiledRoutes) {
    if (r.id >= 2) routeById[r.id] = r;
    else (overflowByKey ??= new Map<string, CompiledRouteIR>()).set(`${r.method}\0${r.pattern}`, r);
  }

  const staticRoutes = state.staticRoutes;
  const staticGet = state.staticGet;
  const hasUnsafeStatic = state.hasUnsafeStaticKey === true;
  const caseSensitive = state.caseSensitive;
  const strict = state.strict;
  const decode = state.decode;

  const syncOrig = (ctx: Context, raw: string): void => {
    if (ctx.originalPath === undefined || ctx.originalPath === ctx.path) {
      (ctx as { originalPath: string }).originalPath = raw;
    }
  };

  const resolveEntry = (
    method: HttpMethod,
    cleanPath: string,
    ctx: Context,
    skipCleanStatic: boolean
  ): HandlerEntry | undefined | null => {
    if (!hasUnsafeStatic && !skipCleanStatic) {
      const staticEntry =
        method === 'GET' && staticGet !== undefined
          ? staticGet.get(cleanPath)
          : lookupStaticEntry(state, method, cleanPath);
      if (staticEntry !== undefined) {
        if (staticEntry.routeId >= 2) {
          ctx.params = EMPTY_PARAMS;
          syncOrig(ctx, cleanPath);
        }
        return staticEntry;
      }
    }

    const packed =
      CLASSIFY_SLOT.path === cleanPath && CLASSIFY_SLOT.cs === caseSensitive
        ? CLASSIFY_SLOT.packed
        : classifyAndSplit(cleanPath, caseSensitive);
    const cls = packed & 3;
    const carrier = ctx as CanonicalPathCarrier;
    let cPath: string;
    let valuePath: string;
    let staticKey: string;
    let segCount: number;
    let checkStatic: boolean;

    if (cls === 0) {
      if (carrier._publishedCanonicalPath === cleanPath) {
        syncOrig(ctx, cleanPath);
        cPath = cleanPath;
        valuePath =
          carrier._canonicalForPath === cleanPath && carrier._canonicalValuePath !== undefined
            ? carrier._canonicalValuePath
            : cleanPath;
      } else {
        const canonical = canonicalizePath(cleanPath, caseSensitive, strict);
        syncOrig(ctx, cleanPath);
        if (canonical.rejected) return null;
        cPath = canonical.path;
        valuePath =
          carrier._canonicalForPath === cleanPath && carrier._canonicalValuePath !== undefined
            ? carrier._canonicalValuePath
            : canonical.valuePath;
        if (ctx.path !== cPath) (ctx as { path: string }).path = cPath;
      }
      staticKey =
        !strict && cPath.length > 1 && cPath.charCodeAt(cPath.length - 1) === 0x2f
          ? cPath.slice(0, -1)
          : cPath;
      segCount = cPath.length === valuePath.length ? splitCanonicalSegments(cPath) : -1;
      checkStatic = true;
    } else {
      cPath = cls === 2 ? cleanPath.toLowerCase() : cleanPath;
      if (cls === 2) (ctx as { path: string }).path = cPath;
      syncOrig(ctx, cleanPath);
      valuePath =
        carrier._canonicalForPath === cleanPath && carrier._canonicalValuePath !== undefined
          ? carrier._canonicalValuePath
          : cleanPath;
      staticKey = cPath;
      segCount = packed >>> 2;
      checkStatic = hasUnsafeStatic || cls === 2;
    }

    if (checkStatic) {
      const staticEntry = lookupStaticEntry(state, method, staticKey);
      if (staticEntry !== undefined) {
        if (staticEntry.routeId >= 2) ctx.params = EMPTY_PARAMS;
        return staticEntry;
      }
    }
    ctx.params = EMPTY_PARAMS;
    if (!state.hasParamRoutes) return undefined;
    const flags =
      (valuePath !== cPath ? 1 : 0) |
      (decode && valuePath.includes('%') ? 2 : 0) |
      (skipCleanStatic && cls === 1 && !hasUnsafeStatic ? 4 : 0);
    return matchDynamicEntry(state, method, cPath, valuePath, segCount, flags, ctx) ?? undefined;
  };

  return {
    hasUnsafeStaticKey: hasUnsafeStatic,

    publishCanonicalPath(ctx: Context): boolean {
      const raw = ctx.path;
      const cleanPath = stripQuery(raw);
      syncOrig(ctx, raw);
      const carrier = ctx as CanonicalPathCarrier;
      let target: string;
      let rawVal: string;
      if ((classifyAndSplit(cleanPath, caseSensitive) & 3) === 1) {
        target = rawVal = cleanPath;
      } else {
        const canonical = canonicalizePath(cleanPath, caseSensitive, strict);
        if (canonical.rejected) return false;
        target = canonical.path;
        rawVal =
          !strict && cleanPath.length > 1 && cleanPath.charCodeAt(cleanPath.length - 1) === 0x2f
            ? collapseAndStrip(cleanPath, true)
            : canonical.valuePath;
      }
      if (rawVal !== target) {
        carrier._canonicalValuePath = rawVal;
        carrier._canonicalForPath = target;
      } else if (carrier._canonicalForPath !== undefined) {
        carrier._canonicalValuePath = undefined;
        carrier._canonicalForPath = undefined;
      }
      carrier._publishedCanonicalPath = target;
      if (ctx.path !== target) (ctx as { path: string }).path = target;
      return true;
    },

    forEachStaticKey(cb: (method: HttpMethod, key: string, routeId: number) => void): void {
      for (const [method, methodMap] of staticRoutes) {
        for (const [key, entry] of methodMap) cb(method, key, entry.routeId);
      }
    },

    matchRouteId(method: HttpMethod, cleanPath: string, ctx: Context, skipCleanStatic = false): number {
      const entry = resolveEntry(method, cleanPath, ctx, skipCleanStatic);
      if (entry === null) return -2;
      if (entry === undefined) return -1;
      const id = entry.routeId;
      return id === UNMATCHED_ROUTE_ID || id === DYNAMIC_OVERFLOW_ROUTE_ID ? -3 : id;
    },

    match(method: HttpMethod, rawPath: string): CompiledRouteMatch | null {
      const path = stripQuery(rawPath);
      const slot = { path, originalPath: path, params: EMPTY_PARAMS } as Context;
      const entry = resolveEntry(method, path, slot, false);
      if (entry === undefined || entry === null) return null;
      let ir =
        entry.routeId >= 2
          ? routeById[entry.routeId]
          : overflowByKey?.get(`${method}\0${entry.routePattern}`);
      if (ir === undefined && entry.routeId < 2 && overflowByKey !== undefined) {
        const p = entry.routePattern;
        ir =
          (method === 'HEAD' ? overflowByKey.get(`GET\0${p}`) : undefined) ??
          overflowByKey.get(`ALL\0${p}`);
      }
      return ir === undefined ? null : { route: ir, params: slot.params };
    },

    findAllowed(rawPath: string): AllowedMethodsResult {
      const info = findAllowedRouteInfo(stripQuery(rawPath), state.root, caseSensitive, strict, decode);
      if (info.allowed.length === 0) return EMPTY_ALLOWED;
      return {
        allowed: info.allowed,
        allowHeader: info.allowed.join(', '),
        ...(info.acceptQuery !== undefined ? { acceptQuery: info.acceptQuery } : {}),
      };
    },
  };
}
