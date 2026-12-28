import { hasCtlChar } from '@nextrush/http-codec/text';
import type {
  HttpMethod,
  Middleware,
  ParamDescriptorIR,
  RouteEntry,
  RouteHandler,
  RouteMetadata,
  SourceOrigin,
} from '@nextrush/types';
import { RouterError } from './errors';
import { constraintKey, parseParamSegment } from './param-constraints';
import {
  BIT_DEEP,
  BIT_WILDCARD,
  createNode,
  NodeType,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';
import { attachDerivedHeadIfMissing, collectRouteHandlers } from './registration-constraints';
import { createRedirectHandler, type RedirectStatus } from './redirect';
import { forEachUriAlias, hasDotSegment } from './canonicalize';
import { allocRouteId, type RouteIdTable } from './route-id';

export interface RegistrationState {
  readonly root: TrieNode;
  readonly caseSensitive: boolean;
  readonly staticRoutes: StaticRouteMap;
  readonly staticGet?: Map<string, HandlerEntry>;
  readonly staticPost?: Map<string, HandlerEntry>;
  readonly routeIds?: RouteIdTable;
  maxDepth: number;
  version: number;
  dodTable?: unknown;
  hasUnsafeStaticKey?: boolean;
}

export function normalizeRegistrationPath(path: string, prefix: string, strict: boolean): string {
  let joinedPrefix = prefix;
  if (joinedPrefix.endsWith('/') && path.startsWith('/')) {
    joinedPrefix = joinedPrefix.slice(0, -1);
  }

  let normalized = joinedPrefix + path;

  if (normalized.includes('//')) {
    normalized = normalized.replace(/\/+/g, '/');
  }

  if (!strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized.startsWith('/') ? normalized : '/' + normalized;
}

function setStaticKey(
  state: RegistrationState,
  m: HttpMethod,
  key: string,
  e: HandlerEntry
): void {
  let map = state.staticRoutes.get(m);
  if (!map) state.staticRoutes.set(m, (map = new Map<string, HandlerEntry>()));
  map.set(key, e);
  if (hasDotSegment(key) || key.includes('//') || key.includes('%')) {
    state.hasUnsafeStaticKey = true;
  }
  if (m === 'GET') state.staticGet?.set(key, e);
  else if (m === 'POST') state.staticPost?.set(key, e);
}

function setStaticWithOptionalHead(
  state: RegistrationState,
  method: HttpMethod,
  key: string,
  entry: HandlerEntry,
  derivedHead: HandlerEntry | undefined
): void {
  setStaticKey(state, method, key, entry);
  if (derivedHead !== undefined) setStaticKey(state, 'HEAD', key, derivedHead);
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

const EMPTY_MIDDLEWARE: Middleware[] = [];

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
  if (hasCtlChar(normalized)) {
    let escaped = '';
    for (let index = 0; index < normalized.length; index += 1) {
      const code = normalized.charCodeAt(index);
      escaped += code <= 0x1f || (code >= 0x7f && code <= 0x9f)
        ? `\\x${code.toString(16).padStart(2, '0')}`
        : normalized.charAt(index);
    }
    throw new RouterError(
      `Route pattern "${escaped}" contains control characters.`,
      {
        code: 'NR_RTR_INVALID_PATH',
        fix: 'Remove ASCII/C1 control characters (0x00-0x1f, 0x7f-0x9f) from the route pattern.',
        details: { method, path: escaped },
      }
    );
  }

  let node = state.root;
  const ancestors: TrieNode[] = [node];
  let segCount = 0;
  let hasParams = false;
  let isWildcard = false;
  let seenParams: Set<string> | undefined;
  let paramDescriptors: ParamDescriptorIR[] | undefined;
  const ranks: number[] = [];
  let rollbacks: (() => void)[] | undefined;
  const trackRollback = (undo: () => void): void => {
    (rollbacks ??= []).push(undo);
  };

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
      const segIdx = segCount;
      segCount++;

      if (part.charCodeAt(0) === 0x3a) {
        hasParams = true;
        const parsed = parseParamSegment(part, normalized);
        const paramName = parsed.name;
        if (seenParams === undefined) {
          seenParams = new Set<string>([paramName]);
        } else if (seenParams.has(paramName)) {
          throw new RouterError(`Duplicate route parameter ":${paramName}" in "${normalized}".`, {
            code: 'NR_RTR_DUPLICATE_PARAM',
            fix: `Use distinct parameter names in "${normalized}", e.g. ":parentId" and ":id".`,
            details: { path: normalized, paramName },
          });
        } else {
          seenParams.add(paramName);
        }

        const desc: ParamDescriptorIR =
          parsed.constraint !== undefined
            ? { name: paramName, segmentIndex: segIdx, constraint: parsed.constraint }
            : { name: paramName, segmentIndex: segIdx };
        (paramDescriptors ??= []).push(desc);

        if (parsed.constraint !== undefined) {
          ranks.push(1);
          const cKey = constraintKey(parsed.constraint);
          const parent = node;
          let list = parent.constrainedParamChildren;
          if (list === undefined) {
            list = [];
            parent.constrainedParamChildren = list;
            trackRollback(() => {
              parent.constrainedParamChildren = undefined;
            });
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
            const child = createNode(part, NodeType.PARAM, 0);
            child.paramName = paramName;
            child.constraint = parsed.constraint;
            child.constraintKey = cKey;
            child.constraintValidator = parsed.validator;
            list.push(child);
            const targetList = list;
            trackRollback(() => {
              targetList.pop();
            });
            if (parent.constrainedParamMap !== undefined) {
              const targetMap = parent.constrainedParamMap;
              targetMap.set(cKey, child);
              trackRollback(() => {
                targetMap.delete(cKey);
              });
            } else if (list.length > 4) {
              const map = new Map<string, TrieNode>();
              for (const item of list) {
                if (item.constraintKey !== undefined) map.set(item.constraintKey, item);
              }
              parent.constrainedParamMap = map;
              trackRollback(() => {
                parent.constrainedParamMap = undefined;
              });
            }
            node = child;
          } else if (existingChild.paramName !== paramName) {
            throw new RouterError(
              `Route param name conflict at "${normalized}": ":${paramName}" ` +
                `conflicts with existing ":${String(existingChild.paramName)}" with the same constraint "<${parsed.constraint.raw}>".`,
              {
                code: 'NR_RTR_PARAM_CONFLICT',
                fix: `Rename ":${paramName}" to ":${String(existingChild.paramName)}" or use a distinct constraint.`,
                details: {
                  path: normalized,
                  paramName,
                  existingParamName: existingChild.paramName,
                  constraint: parsed.constraint.raw,
                },
              }
            );
          } else {
            node = existingChild;
          }
        } else {
          ranks.push(2);
          const parent = node;
          if (!parent.paramChild) {
            const child = createNode(part, NodeType.PARAM, 0);
            child.paramName = paramName;
            parent.paramChild = child;
            trackRollback(() => {
              parent.paramChild = undefined;
            });
          } else if (parent.paramChild.paramName !== paramName) {
            throw new RouterError(
              `Route param name conflict at "${normalized}": ":${paramName}" ` +
                `conflicts with existing ":${String(parent.paramChild.paramName)}" at the same position.`,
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
        throw new RouterError(
          `Invalid double-star wildcard "**" in route pattern "${normalized}".`,
          {
            code: 'NR_RTR_INVALID_WILDCARD',
            fix: `Use a single terminal "*" catch-all segment at the end of "${normalized}", e.g. "${suggestion}".`,
            details: { path: normalized, segment: part },
          }
        );
      } else if (part === '*') {
        if (pos < normLen) {
          throw new RouterError(
            `Wildcard "*" must be the final segment in route pattern "${normalized}".`,
            {
              code: 'NR_RTR_INVALID_WILDCARD',
              fix: `Replace mid-pattern "*" with a named parameter (e.g. ":segment") or move "*" to the end of "${normalized}".`,
              details: { path: normalized, segmentIndex: segIdx },
            }
          );
        }
        hasParams = true;
        isWildcard = true;
        ranks.push(3);
        const parent = node;
        if (parent.wildcardChild === undefined) {
          parent.wildcardChild = createNode('*', NodeType.WILDCARD, 0);
          trackRollback(() => {
            parent.wildcardChild = undefined;
          });
        }
        ancestors.push((node = parent.wildcardChild));
        break;
      } else {
        ranks.push(0);
        const key = state.caseSensitive ? part : part.toLowerCase();
        const parent = node;
        let child = parent.children.get(key);
        if (!child) {
          child = createNode(key, NodeType.STATIC, 0);
          parent.children.set(key, child);
          trackRollback(() => {
            parent.children.delete(key);
          });
        }
        const targetChild = child;
        collectUriAliases(key, state.caseSensitive, (alias) => {
          if (!parent.children.has(alias)) {
            parent.children.set(alias, targetChild);
            trackRollback(() => {
              parent.children.delete(alias);
            });
          }
        });
        node = child;
      }
      ancestors.push(node);
    }

    ({ combinedMiddleware, finalHandler, mergedMetadata } = collectRouteHandlers(
      method,
      normalized,
      middleware,
      entries,
      EMPTY_MIDDLEWARE,
    ));

    existing = node.handlers.get(method);
    if (existing && !(method === 'HEAD' && existing.autoHead)) {
      throw new RouterError(`Route conflict: ${method} ${normalized} is already registered.`, {
        code: 'NR_RTR_ROUTE_CONFLICT',
        fix: `Remove the duplicate ${method} ${normalized} registration or mount one under a distinct prefix.`,
        details: { method, path: normalized },
      });
    }
  } catch (err) {
    // Roll back trie edges in LIFO order so failed registrations leave no zombie nodes.
    if (rollbacks !== undefined) {
      for (let i = rollbacks.length - 1; i >= 0; i--) {
        rollbacks[i]?.();
      }
    }
    throw err;
  }

  if (state.root.depthMask === -1) state.root.depthMask = 0;
  if (segCount > state.maxDepth) state.maxDepth = segCount;
  const leafIdx = ancestors.length - 1;
  const maskEnd = isWildcard ? leafIdx : leafIdx + 1;
  for (let i = 0; i < maskEnd; i++) {
    const a = ancestors[i]!;
    const rem = leafIdx - i;
    const bit = isWildcard ? BIT_WILDCARD : rem < 28 ? 1 << rem : BIT_DEEP;
    a.depthMask = (a.depthMask === -1 ? 0 : (a.depthMask ?? 0)) | bit;
  }

  const routeId =
    existing !== undefined ? existing.routeId : allocRouteId(state.routeIds, method, normalized);

  const handlerEntry: HandlerEntry = {
    handler: finalHandler,
    middleware: combinedMiddleware,
    autoHead: false,
    metadata: mergedMetadata,
    routeId,
    routePattern: normalized,
    precedence: {
      ranks,
      routeId,
      wildcard: isWildcard,
    },
    mountPrefix,
    mountOrdinal,
    ...(paramDescriptors !== undefined ? { params: paramDescriptors } : {}),
    ...(isWildcard ? { isWildcard: true } : {}),
    ...(extra?.origin !== undefined ? { origin: extra.origin } : {}),
    ...(extra?.groupPrefix !== undefined ? { groupPrefix: extra.groupPrefix } : {}),
    ...(extra?.isAnyMethod ? { isAnyMethod: true } : {}),
  };

  node.handlers.set(method, handlerEntry);
  if (method === 'GET') node.getEntry = handlerEntry;
  else if (method === 'POST') node.postEntry = handlerEntry;
  state.dodTable = undefined;
  state.version++;

  const staticKey = hasParams
    ? undefined
    : state.caseSensitive
      ? normalized
      : normalized.toLowerCase();

  const derivedHead = attachDerivedHeadIfMissing(
    node,
    method,
    normalized,
    ranks,
    isWildcard,
    handlerEntry,
    state.routeIds,
  );

  if (staticKey !== undefined) {
    setStaticWithOptionalHead(state, method, staticKey, handlerEntry, derivedHead);
    collectUriAliases(staticKey, state.caseSensitive, (alias) => {
      setStaticWithOptionalHead(state, method, alias, handlerEntry, derivedHead);
    });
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
