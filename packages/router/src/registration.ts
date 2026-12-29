import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type {
  HttpMethod,
  Middleware,
  ParamDescriptorIR,
  RouteEntry,
  RouteHandler,
  RouteMetadata,
  SourceOrigin,
} from '@nextrush/types';
import { ACCEPT_QUERY_GUARD } from './accept-query-symbols';
import { forEachUriAlias, hasDotSegment } from './canonicalize';
import {
  BIT_DEEP,
  BIT_WILDCARD,
  EMPTY_CHILDREN,
  EMPTY_HANDLERS,
  EMPTY_MIDDLEWARE,
  FLAG_ALIAS,
  FLAG_DYN,
  FLAG_STATIC,
  NodeType,
  createInternalNode,
  getMethodEntry,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './compiled-trie';
import { RouterError } from './errors';
import { constraintKey, parseParamSegment } from './param-constraints';
import { createRedirectHandler, type RedirectStatus } from './redirect';
import { attachDerivedHeadIfMissing, collectRouteHandlers } from './registration-constraints';
import { allocRouteId, type RouteIdTable } from './route-id';

export interface RegistrationState {
  readonly root: TrieNode;
  readonly caseSensitive: boolean;
  readonly staticRoutes: StaticRouteMap;
  readonly staticGet?: Map<string, HandlerEntry>;
  readonly staticHead?: Map<string, HandlerEntry>;
  readonly staticPost?: Map<string, HandlerEntry>;
  readonly routeIds?: RouteIdTable;
  maxDepth: number;
  version: number;
  hasUnsafeStaticKey?: boolean;
}

export function normalizeRegistrationPath(path: string, prefix: string, strict: boolean): string {
  let normalized =
    prefix.length === 0
      ? path
      : prefix.charCodeAt(prefix.length - 1) === 0x2f && path.charCodeAt(0) === 0x2f
        ? prefix.slice(0, -1) + path
        : prefix + path;
  if (normalized.includes('//')) normalized = normalized.replace(/\/+/g, '/');
  if (!strict && normalized.length > 1 && normalized.charCodeAt(normalized.length - 1) === 0x2f) {
    normalized = normalized.slice(0, -1);
  }
  return normalized.charCodeAt(0) === 0x2f ? normalized : '/' + normalized;
}

function scanPathFlags(path: string): number {
  let flags = 0;
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return flags | 1;
    if (c === 0x25 || c === 0x20 || c > 0x7f) flags |= 2;
    if (c === 0x2e || c === 0x5c || c === 0x25) flags |= 4;
    if (c >= 0x41 && c <= 0x5a) flags |= 8;
  }
  return flags;
}

function setStaticKey(
  state: RegistrationState,
  m: HttpMethod,
  key: string,
  e: HandlerEntry,
  checkUnsafe: boolean
): void {
  let map =
    m === 'GET'
      ? state.staticGet
      : m === 'HEAD'
        ? state.staticHead
        : m === 'POST'
          ? state.staticPost
          : state.staticRoutes.get(m);
  if (map === undefined) state.staticRoutes.set(m, (map = new Map<string, HandlerEntry>()));
  else if (map.size === 0) state.staticRoutes.set(m, map);
  map.set(key, e);
  if (checkUnsafe && (hasDotSegment(key) || key.includes('//') || key.includes('%'))) {
    state.hasUnsafeStaticKey = true;
  }
}

function collectUriAliases(
  value: string,
  caseSensitive: boolean,
  onAlias: (alias: string) => void
): void {
  let needsAlias = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x25 || code === 0x20 || code > 0x7f) {
      needsAlias = true;
      break;
    }
  }
  if (!needsAlias) return;
  const seen = new Set<string>();
  forEachUriAlias(value, caseSensitive, (alias) => {
    if (seen.has(alias)) return;
    seen.add(alias);
    onAlias(alias);
    if (caseSensitive && alias.includes('%')) {
      const lowerHex = alias.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
      if (lowerHex !== alias && lowerHex !== value && !seen.has(lowerHex)) {
        seen.add(lowerHex);
        onAlias(lowerHex);
      }
    }
  });
}

// Flat zero-closure rollback stack for synchronous addRoute.
const rbParent: TrieNode[] = [];
const rbOp: number[] = [];
const rbKey: (string | undefined)[] = [];
const rbOld: (TrieNode | undefined)[] = [];
const addAncestors: TrieNode[] = [];

function pushStaticChild(parent: TrieNode, key: string, child: TrieNode, top: number): number {
  parent._f = (parent._f ?? 0) | FLAG_STATIC;
  if (parent.children === EMPTY_CHILDREN) {
    if (parent._k === undefined) {
      parent._k = key;
      parent._c = child;
      rbParent[top] = parent;
      rbOp[top] = 1;
      return top + 1;
    }
    const m = new Map<string, TrieNode>();
    m.set(parent._k, parent._c!);
    m.set(key, child);
    parent.children = m;
    parent._s = [parent._k, parent._c!, key, child];
    rbParent[top] = parent;
    rbOp[top] = 2;
    rbKey[top] = parent._k;
    rbOld[top] = parent._c;
    parent._k = undefined;
    parent._c = undefined;
    return top + 1;
  }
  const prevSize = parent.children.size;
  parent.children.set(key, child);
  if (prevSize === 0) {
    parent._k = key;
    parent._c = child;
  } else if (prevSize === 1 && parent._k !== undefined) {
    parent._s = [parent._k, parent._c!, key, child];
    parent._k = undefined;
    parent._c = undefined;
  } else if (parent._s !== undefined) {
    if (parent.children.size <= 4) parent._s.push(key, child);
    else parent._s = undefined;
  }
  rbParent[top] = parent;
  rbOp[top] = 3;
  rbKey[top] = key;
  return top + 1;
}

function rollbackTrie(top: number): void {
  for (let i = top - 1; i >= 0; i--) {
    const p = rbParent[i]!;
    const op = rbOp[i]!;
    if (op === 1) {
      p._k = undefined;
      p._c = undefined;
      p._f = (p._f ?? 0) & ~FLAG_STATIC;
    } else if (op === 2) {
      p.children = EMPTY_CHILDREN;
      p._s = undefined;
      p._k = rbKey[i];
      p._c = rbOld[i];
    } else if (op === 3) {
      p.children.delete(rbKey[i]!);
      p._s = undefined;
      if (p.children.size === 0) {
        p._k = undefined;
        p._c = undefined;
        p._f = (p._f ?? 0) & ~FLAG_STATIC;
      } else if (p.children.size === 1) {
        for (const [k, v] of p.children) {
          p._k = k;
          p._c = v;
          break;
        }
      }
    } else if (op === 4) p.paramChild = undefined;
    else if (op === 5) p.wildcardChild = undefined;
    else if (op === 6) p.constrainedParamChildren = undefined;
    else if (op === 7) p.constrainedParamChildren?.pop();
    else if (op === 8) p.constrainedParamMap = undefined;
    else if (op === 9) p.constrainedParamMap?.delete(rbKey[i]!);
    rbParent[i] = undefined as unknown as TrieNode;
    rbOld[i] = undefined;
  }
}

export interface RouteExtraMeta {
  readonly origin?: SourceOrigin;
  readonly groupPrefix?: string;
  readonly isAnyMethod?: boolean;
}

export function addRoute(
  method: HttpMethod,
  normalized: string,
  entries: RouteEntry[],
  middleware: Middleware[],
  state: RegistrationState,
  mountPrefix?: string,
  mountOrdinal?: number,
  extra?: RouteExtraMeta,
  onAdded?: (method: HttpMethod, pattern: string, hasDerivedHead: boolean) => void
): boolean {
  const pathFlags = scanPathFlags(normalized);
  if ((pathFlags & 1) !== 0) {
    let escaped = '';
    for (let i = 0; i < normalized.length; i++) {
      const code = normalized.charCodeAt(i);
      escaped +=
        code <= 0x1f || (code >= 0x7f && code <= 0x9f)
          ? `\\x${code.toString(16).padStart(2, '0')}`
          : normalized.charAt(i);
    }
    throw new RouterError(`Route pattern "${escaped}" contains control characters.`, {
      code: 'NR_RTR_INVALID_PATH',
      fix: 'Remove ASCII/C1 control characters (0x00-0x1f, 0x7f-0x9f) from the route pattern.',
      details: { method, path: escaped },
    });
  }

  const hasSpecialChars = (pathFlags & 2) !== 0;
  const checkUnsafe = (pathFlags & 4) !== 0;
  const needLower = !state.caseSensitive && ((pathFlags & 8) !== 0 || hasSpecialChars);

  let node = state.root;
  let ancLen = 0;
  addAncestors[ancLen++] = node;
  let segCount = 0;
  let hasParams = false;
  let isWildcard = false;
  let seenParams: Set<string> | undefined;
  let pName0: string | undefined;
  let pName1: string | undefined;
  let paramDescriptors: ParamDescriptorIR[] | undefined;
  let rbTop = 0;

  let existing: HandlerEntry | undefined;
  let combinedMiddleware: Middleware[];
  let finalHandler: RouteHandler;
  let mergedMetadata: RouteMetadata | undefined;

  try {
    const normLen = normalized.length;
    let pos = 0;
    while (pos < normLen) {
      if (normalized.charCodeAt(pos) === 0x2f) {
        pos++;
        continue;
      }
      let nextSlash = normalized.indexOf('/', pos);
      if (nextSlash === -1) nextSlash = normLen;
      const part = normalized.slice(pos, nextSlash);
      pos = nextSlash + 1;
      const segIdx = segCount++;

      if (part.charCodeAt(0) === 0x3a) {
        hasParams = true;
        const parsed = parseParamSegment(part, normalized);
        const paramName = parsed.name;
        if (pName0 === undefined) {
          pName0 = paramName;
        } else if (pName1 === undefined) {
          if (paramName === pName0) {
            throw new RouterError(`Duplicate route parameter ":${paramName}" in "${normalized}".`, {
              code: 'NR_RTR_DUPLICATE_PARAM',
              fix: `Use distinct parameter names in "${normalized}", e.g. ":parentId" and ":id".`,
              details: { path: normalized, paramName },
            });
          }
          pName1 = paramName;
        } else {
          seenParams ??= new Set<string>([pName0, pName1]);
          if (seenParams.has(paramName)) {
            throw new RouterError(`Duplicate route parameter ":${paramName}" in "${normalized}".`, {
              code: 'NR_RTR_DUPLICATE_PARAM',
              fix: `Use distinct parameter names in "${normalized}", e.g. ":parentId" and ":id".`,
              details: { path: normalized, paramName },
            });
          }
          seenParams.add(paramName);
        }

        (paramDescriptors ??= []).push(
          parsed.constraint !== undefined
            ? { name: paramName, segmentIndex: segIdx, constraint: parsed.constraint }
            : { name: paramName, segmentIndex: segIdx }
        );

        if (parsed.constraint !== undefined) {
          const cKey = constraintKey(parsed.constraint);
          const parent = node;
          let list = parent.constrainedParamChildren;
          if (list === undefined) {
            list = parent.constrainedParamChildren = [];
            parent._f = (parent._f ?? 0) | FLAG_DYN;
            rbParent[rbTop] = parent;
            rbOp[rbTop++] = 6;
          }
          let existingChild = parent.constrainedParamMap?.get(cKey);
          if (existingChild === undefined && parent.constrainedParamMap === undefined) {
            for (const child of list) {
              if (child.constraintKey === cKey) {
                existingChild = child;
                break;
              }
            }
          }
          if (existingChild === undefined) {
            const child = createInternalNode(part, NodeType.PARAM, 0);
            child.paramName = paramName;
            child.constraint = parsed.constraint;
            child.constraintKey = cKey;
            child.constraintValidator = parsed.validator;
            list.push(child);
            rbParent[rbTop] = parent;
            rbOp[rbTop++] = 7;
            if (parent.constrainedParamMap !== undefined) {
              parent.constrainedParamMap.set(cKey, child);
              rbParent[rbTop] = parent;
              rbOp[rbTop] = 9;
              rbKey[rbTop++] = cKey;
            } else if (list.length > 4) {
              const map = new Map<string, TrieNode>();
              for (const item of list) if (item.constraintKey !== undefined) map.set(item.constraintKey, item);
              parent.constrainedParamMap = map;
              rbParent[rbTop] = parent;
              rbOp[rbTop++] = 8;
            }
            node = child;
          } else if (existingChild.paramName !== paramName) {
            throw new RouterError(
              `Route param name conflict at "${normalized}": ":${paramName}" conflicts with existing ":${String(existingChild.paramName)}" with the same constraint "<${parsed.constraint.raw}>".`,
              {
                code: 'NR_RTR_PARAM_CONFLICT',
                fix: `Rename ":${paramName}" to ":${String(existingChild.paramName)}" or use a distinct constraint.`,
                details: { path: normalized, paramName, existingParamName: existingChild.paramName, constraint: parsed.constraint.raw },
              }
            );
          } else {
            node = existingChild;
          }
        } else {
          const parent = node;
          if (parent.paramChild === undefined) {
            const child = createInternalNode(part, NodeType.PARAM, 0);
            child.paramName = paramName;
            parent.paramChild = child;
            parent._f = (parent._f ?? 0) | FLAG_DYN;
            rbParent[rbTop] = parent;
            rbOp[rbTop++] = 4;
          } else if (parent.paramChild.paramName !== paramName) {
            throw new RouterError(
              `Route param name conflict at "${normalized}": ":${paramName}" conflicts with existing ":${String(parent.paramChild.paramName)}" at the same position.`,
              {
                code: 'NR_RTR_PARAM_CONFLICT',
                fix: `Rename ":${paramName}" to ":${String(parent.paramChild.paramName)}" or register under a distinct static prefix.`,
                details: { path: normalized, paramName, existingParamName: parent.paramChild.paramName },
              }
            );
          }
          node = parent.paramChild;
        }
      } else if (part === '**') {
        let suggestEnd = normalized.indexOf('**');
        if (suggestEnd < 0) suggestEnd = normalized.length;
        while (suggestEnd > 0 && normalized.charCodeAt(suggestEnd - 1) === 47) suggestEnd -= 1;
        const suggestion = suggestEnd === 0 ? '/*' : `${normalized.slice(0, suggestEnd)}/*`;
        throw new RouterError(`Invalid double-star wildcard "**" in route pattern "${normalized}".`, {
          code: 'NR_RTR_INVALID_WILDCARD',
          fix: `Use a single terminal "*" catch-all segment at the end of "${normalized}", e.g. "${suggestion}".`,
          details: { path: normalized, segment: part },
        });
      } else if (part === '*') {
        if (pos < normLen) {
          throw new RouterError(`Wildcard "*" must be the final segment in route pattern "${normalized}".`, {
            code: 'NR_RTR_INVALID_WILDCARD',
            fix: `Replace mid-pattern "*" with a named parameter (e.g. ":segment") or move "*" to the end of "${normalized}".`,
            details: { path: normalized, segmentIndex: segIdx },
          });
        }
        hasParams = true;
        isWildcard = true;
        const parent = node;
        if (parent.wildcardChild === undefined) {
          parent.wildcardChild = createInternalNode('*', NodeType.WILDCARD, 0);
          parent._f = (parent._f ?? 0) | FLAG_DYN;
          rbParent[rbTop] = parent;
          rbOp[rbTop++] = 5;
        }
        addAncestors[ancLen++] = node = parent.wildcardChild;
        break;
      } else {
        const key = needLower ? part.toLowerCase() : part;
        const parent = node;
        let child = parent._k !== undefined ? (parent._k === key ? parent._c : undefined) : parent.children.get(key);
        if (child === undefined) {
          child = createInternalNode(key, NodeType.STATIC, 0);
          rbTop = pushStaticChild(parent, key, child, rbTop);
        }
        if (hasSpecialChars) {
          const targetChild = child;
          collectUriAliases(key, state.caseSensitive, (alias) => {
            const exists = parent._k !== undefined ? parent._k === alias : parent.children.has(alias);
            if (!exists) {
              parent._f = (parent._f ?? 0) | FLAG_ALIAS;
              rbTop = pushStaticChild(parent, alias, targetChild, rbTop);
            }
          });
        }
        node = child;
      }
      addAncestors[ancLen++] = node;
    }

    const e0 = middleware.length === 0 && entries.length === 1 ? entries[0] : undefined;
    if (
      typeof e0 === 'function' &&
      (e0 as unknown as Partial<Record<symbol, unknown>>)[ROUTE_METADATA] === undefined &&
      (e0 as unknown as Partial<Record<symbol, unknown>>)[ACCEPT_QUERY_GUARD] !== true
    ) {
      combinedMiddleware = EMPTY_MIDDLEWARE;
      finalHandler = e0;
      mergedMetadata = undefined;
    } else {
      ({ combinedMiddleware, finalHandler, mergedMetadata } = collectRouteHandlers(
        method,
        normalized,
        middleware,
        entries,
        EMPTY_MIDDLEWARE
      ));
    }

    existing = getMethodEntry(node, method);
    if (existing !== undefined && !(method === 'HEAD' && existing.autoHead)) {
      throw new RouterError(`Route conflict: ${method} ${normalized} is already registered.`, {
        code: 'NR_RTR_ROUTE_CONFLICT',
        fix: `Remove the duplicate ${method} ${normalized} registration or mount one under a distinct prefix.`,
        details: { method, path: normalized },
      });
    }
  } catch (err) {
    rollbackTrie(rbTop);
    for (let i = 0; i < ancLen; i++) addAncestors[i] = undefined as unknown as TrieNode;
    throw err;
  }

  for (let i = 0; i < rbTop; i++) {
    rbParent[i] = undefined as unknown as TrieNode;
    rbOld[i] = undefined;
  }

  if (state.root.depthMask === -1) state.root.depthMask = 0;
  if (segCount > state.maxDepth) state.maxDepth = segCount;
  const leafIdx = ancLen - 1;
  const maskEnd = isWildcard ? leafIdx : leafIdx + 1;
  for (let i = 0; i < maskEnd; i++) {
    const a = addAncestors[i]!;
    const rem = leafIdx - i;
    const bit = isWildcard ? BIT_WILDCARD : rem < 28 ? 1 << rem : BIT_DEEP;
    a.depthMask = (a.depthMask === -1 ? 0 : (a.depthMask ?? 0)) | bit;
  }
  for (let i = 0; i < ancLen; i++) addAncestors[i] = undefined as unknown as TrieNode;

  const routeId =
    existing !== undefined ? existing.routeId : allocRouteId(state.routeIds, method, normalized);

  const handlerEntry: HandlerEntry = {
    handler: finalHandler,
    middleware: combinedMiddleware,
    autoHead: false,
    autoHeadSource: undefined,
    metadata: mergedMetadata,
    routeId,
    routePattern: normalized,
    precedence: undefined,
    mountPrefix,
    mountOrdinal,
    params: paramDescriptors,
    isWildcard: isWildcard ? true : undefined,
    origin: extra?.origin,
    groupPrefix: extra?.groupPrefix,
    isAnyMethod: extra?.isAnyMethod ? true : undefined,
  };

  if (method === 'GET') {
    node.getEntry = handlerEntry;
    if (node.handlers !== EMPTY_HANDLERS) node.handlers.set('GET', handlerEntry);
  } else if (method === 'POST') {
    node.postEntry = handlerEntry;
    if (node.handlers !== EMPTY_HANDLERS) node.handlers.set('POST', handlerEntry);
  } else if (method === 'HEAD') {
    node._h = handlerEntry;
    if (node.handlers !== EMPTY_HANDLERS) node.handlers.set('HEAD', handlerEntry);
  } else {
    if (node.handlers === EMPTY_HANDLERS) {
      const m = new Map<HttpMethod, HandlerEntry>();
      if (node.getEntry !== undefined) m.set('GET', node.getEntry);
      if (node._h !== undefined) m.set('HEAD', node._h);
      if (node.postEntry !== undefined) m.set('POST', node.postEntry);
      node.handlers = m;
    }
    node.handlers.set(method, handlerEntry);
  }
  state.version++;

  const staticKey = hasParams ? undefined : needLower ? normalized.toLowerCase() : normalized;
  const derivedHead = attachDerivedHeadIfMissing(node, method, normalized, handlerEntry, state.routeIds);

  if (staticKey !== undefined) {
    setStaticKey(state, method, staticKey, handlerEntry, checkUnsafe);
    if (derivedHead !== undefined) setStaticKey(state, 'HEAD', staticKey, derivedHead, checkUnsafe);
    if (hasSpecialChars) {
      collectUriAliases(staticKey, state.caseSensitive, (alias) => {
        setStaticKey(state, method, alias, handlerEntry, true);
        if (derivedHead !== undefined) setStaticKey(state, 'HEAD', alias, derivedHead, true);
      });
    }
  }

  onAdded?.(method, normalized, derivedHead !== undefined);
  return hasParams;
}

export type RegisterRouteFn = (method: HttpMethod, path: string, entries: RouteEntry[]) => void;

export function registerRedirect(
  from: string,
  to: string,
  status: RedirectStatus,
  addRoute: RegisterRouteFn
): void {
  const redirectHandler = createRedirectHandler(to, status);
  addRoute('GET', from, [redirectHandler]);
  addRoute('HEAD', from, [redirectHandler]);
  if (status === 307 || status === 308) {
    addRoute('POST', from, [redirectHandler]);
    addRoute('PUT', from, [redirectHandler]);
    addRoute('PATCH', from, [redirectHandler]);
    addRoute('DELETE', from, [redirectHandler]);
    addRoute('QUERY', from, [redirectHandler]);
  }
}
