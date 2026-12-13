import {
  HTTP_METHODS,
  ROUTE_METADATA,
  type HttpMethod,
  type MetadataContribution,
  type Middleware,
  type ParamDescriptorIR,
  type RouteDefinition,
  type RouteEntry,
  type RouteMetadata,
} from '@nextrush/types';
import { RouterError } from './errors';
import { constraintKey, parseParamSegment } from './param-constraints';
import {
  BIT_DEEP,
  BIT_WILDCARD,
  compileExecutor,
  createNode,
  NodeType,
  type HandlerEntry,
  type StaticRouteMap,
  type TrieNode,
} from './segment-trie';
import {
  ACCEPT_QUERY_GUARD,
  ACCEPT_QUERY_OPTIONS,
  createAcceptQueryGuard,
  type AcceptQueryOptions,
} from './accept-query';
import { mergeContributions, readContribution } from './route-metadata';
import { createRedirectHandler, type RedirectStatus } from './redirect';
import { hasDotSegment, uriAliasFor } from './canonicalize';
import { allocRouteId, type RouteIdTable } from './route-id';

export interface RegistrationState {
  readonly root: TrieNode;
  readonly caseSensitive: boolean;
  readonly staticRoutes: StaticRouteMap;
  readonly staticGet?: Map<string, HandlerEntry>;
  readonly staticPost?: Map<string, HandlerEntry>;
  readonly routeDefinitions: RouteDefinition[];
  readonly routeIds?: RouteIdTable;
  maxDepth: number;
  dodTable?: unknown;
  hasUnsafeStaticKey?: boolean;
  onRouteRegistered?: (
    method: HttpMethod,
    path: string,
    middleware: readonly Middleware[],
    metadata?: RouteMetadata,
    mountPrefix?: string
  ) => void;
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
  if (m === 'GET' || m === 'POST') {
    if (hasDotSegment(key) || key.includes('//') || key.includes('%')) {
      state.hasUnsafeStaticKey = true;
    }
    if (m === 'GET') state.staticGet?.set(key, e);
    else state.staticPost?.set(key, e);
  }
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
  const alias = uriAliasFor(value, caseSensitive);
  if (alias === undefined || alias === value) return;
  onAlias(alias);
  if (caseSensitive && alias.includes('%')) {
    const lowerHex = alias.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    if (lowerHex !== alias && lowerHex !== value) onAlias(lowerHex);
  }
}

const EMPTY_MIDDLEWARE: Middleware[] = [];

export function addRoute(
  method: HttpMethod,
  normalized: string,
  entries: RouteEntry[],
  middleware: Middleware[],
  state: RegistrationState,
  recordIntrospection = true,
  mountPrefix?: string,
  mountOrdinal?: number
): boolean {
  let node = state.root;
  if (node.depthMask === -1) node.depthMask = 0;
  const ancestors: TrieNode[] = [node];
  let segCount = 0;
  let hasParams = false;
  let isWildcard = false;
  let seenParams: Set<string> | undefined;
  let paramDescriptors: ParamDescriptorIR[] | undefined;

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
        const cKey = constraintKey(parsed.constraint);
        const list = (node.constrainedParamChildren ??= []);
        let existing: TrieNode | undefined;
        for (const child of list) {
          if (child.constraintKey === cKey) {
            existing = child;
            break;
          }
        }
        if (existing === undefined) {
          const child = createNode(part, NodeType.PARAM, 0);
          child.paramName = paramName;
          child.constraint = parsed.constraint;
          child.constraintKey = cKey;
          child.constraintValidator = parsed.validator;
          list.push(child);
          node = child;
        } else if (existing.paramName !== paramName) {
          throw new RouterError(
            `Route param name conflict at "${normalized}": ":${paramName}" ` +
              `conflicts with existing ":${String(existing.paramName)}" with the same constraint "<${parsed.constraint.raw}>".`,
            {
              code: 'NR_RTR_PARAM_CONFLICT',
              fix: `Rename ":${paramName}" to ":${String(existing.paramName)}" or use a distinct constraint.`,
              details: {
                path: normalized,
                paramName,
                existingParamName: existing.paramName,
                constraint: parsed.constraint.raw,
              },
            }
          );
        } else {
          node = existing;
        }
      } else {
        if (!node.paramChild) {
          node.paramChild = createNode(part, NodeType.PARAM, 0);
          node.paramChild.paramName = paramName;
        } else if (node.paramChild.paramName !== paramName) {
          throw new RouterError(
            `Route param name conflict at "${normalized}": ":${paramName}" ` +
              `conflicts with existing ":${String(node.paramChild.paramName)}" at the same position.`,
            {
              code: 'NR_RTR_PARAM_CONFLICT',
              fix: `Rename ":${paramName}" to ":${String(node.paramChild.paramName)}" or register under a distinct static prefix.`,
              details: { path: normalized, paramName, existingParamName: node.paramChild.paramName },
            }
          );
        }
        node = node.paramChild;
      }
    } else if (part === '*') {
      hasParams = true;
      isWildcard = true;
      node.wildcardChild ??= createNode('*', NodeType.WILDCARD, 0);
      ancestors.push((node = node.wildcardChild));
      break;
    } else {
      const key = state.caseSensitive ? part : part.toLowerCase();
      let child = node.children.get(key);
      if (!child) {
        child = createNode(key, NodeType.STATIC, 0);
        node.children.set(key, child);
      }
      const targetChild = child;
      collectUriAliases(key, state.caseSensitive, (alias) => {
        if (!node.children.has(alias)) node.children.set(alias, targetChild);
      });
      node = child;
    }
    ancestors.push(node);
  }

  if (segCount > state.maxDepth) state.maxDepth = segCount;
  const leafIdx = ancestors.length - 1;
  const maskEnd = isWildcard ? leafIdx : leafIdx + 1;
  for (let i = 0; i < maskEnd; i++) {
    const a = ancestors[i]!;
    const rem = leafIdx - i;
    const bit = isWildcard ? BIT_WILDCARD : rem < 28 ? 1 << rem : BIT_DEEP;
    a.depthMask = (a.depthMask === -1 ? 0 : (a.depthMask ?? 0)) | bit;
  }

  const functions: Middleware[] = [];
  const contributions: MetadataContribution[] = [];
  const baseMiddleware: Middleware[] = [];
  let acceptQueryAllowEmptyBody = false;
  let firstAcceptQueryInFunctions = -1;
  let hasAcceptQueryMiddleware = false;

  for (const mw of middleware) {
    const carrier = mw as unknown as Partial<Record<symbol, unknown>>;
    const contribution = carrier[ROUTE_METADATA] as MetadataContribution | undefined;
    if (contribution) contributions.push(contribution);
    if (carrier[ACCEPT_QUERY_GUARD] === true) {
      hasAcceptQueryMiddleware = true;
      const opts = carrier[ACCEPT_QUERY_OPTIONS] as AcceptQueryOptions | undefined;
      if (opts?.allowEmptyBody) acceptQueryAllowEmptyBody = true;
      continue;
    }
    baseMiddleware.push(mw);
  }

  for (const routeEntry of entries) {
    const contribution = readContribution(routeEntry);
    if (contribution) contributions.push(contribution);
    if (typeof routeEntry === 'function') {
      const carrier = routeEntry as unknown as Partial<Record<symbol, unknown>>;
      if (carrier[ACCEPT_QUERY_GUARD] === true) {
        hasAcceptQueryMiddleware = true;
        if (firstAcceptQueryInFunctions === -1) {
          firstAcceptQueryInFunctions = functions.length;
        }
        const opts = carrier[ACCEPT_QUERY_OPTIONS] as AcceptQueryOptions | undefined;
        if (opts?.allowEmptyBody) acceptQueryAllowEmptyBody = true;
        continue;
      }
      functions.push(routeEntry);
    }
  }

  const mergedMetadata =
    contributions.length === 0 ? undefined : Object.freeze(mergeContributions(contributions));
  const finalHandler = functions.pop();
  if (!finalHandler) {
    throw new RouterError('At least one handler is required', {
      code: 'NR_RTR_MISSING_HANDLER',
      fix: `Pass a route handler function as the final argument to ${method} ${normalized}.`,
      details: { method, path: normalized },
    });
  }

  if (
    hasAcceptQueryMiddleware &&
    mergedMetadata?.acceptQuery !== undefined &&
    mergedMetadata.acceptQuery.length > 0
  ) {
    const guard = createAcceptQueryGuard(mergedMetadata.acceptQuery, {
      allowEmptyBody: acceptQueryAllowEmptyBody,
    });
    const insertAt =
      firstAcceptQueryInFunctions !== -1 && firstAcceptQueryInFunctions <= functions.length
        ? firstAcceptQueryInFunctions
        : 0;
    functions.splice(insertAt, 0, guard);
  }

  const combinedMiddleware =
    functions.length > 0
      ? baseMiddleware.concat(functions)
      : baseMiddleware.length > 0
        ? baseMiddleware.slice()
        : EMPTY_MIDDLEWARE;

  const executor = compileExecutor(finalHandler, combinedMiddleware);

  const existing = node.handlers.get(method);
  if (existing && !(method === 'HEAD' && existing.autoHead)) {
    throw new RouterError(`Route conflict: ${method} ${normalized} is already registered.`, {
      code: 'NR_RTR_ROUTE_CONFLICT',
      fix: `Remove the duplicate ${method} ${normalized} registration or mount one under a distinct prefix.`,
      details: { method, path: normalized },
    });
  }

  const routeId =
    existing !== undefined ? existing.routeId : allocRouteId(state.routeIds, method, normalized);

  const handlerEntry: HandlerEntry = {
    handler: finalHandler,
    middleware: combinedMiddleware,
    executor,
    directSyncHandler: combinedMiddleware.length === 0 ? finalHandler : undefined,
    autoHead: false,
    metadata: mergedMetadata,
    routeId,
    routePattern: normalized,
    mountPrefix,
    mountOrdinal,
    ...(paramDescriptors !== undefined ? { params: paramDescriptors } : {}),
    ...(isWildcard ? { isWildcard: true } : {}),
  };

  node.handlers.set(method, handlerEntry);
  if (method === 'GET') node.getEntry = handlerEntry;
  else if (method === 'POST') node.postEntry = handlerEntry;
  state.dodTable = undefined;

  const staticKey = hasParams
    ? undefined
    : state.caseSensitive
      ? normalized
      : normalized.toLowerCase();

  let derivedHead: HandlerEntry | undefined;
  if (method === 'GET' && !node.handlers.has('HEAD')) {
    derivedHead = {
      ...handlerEntry,
      autoHead: true,
      metadata: undefined,
      routeId: allocRouteId(state.routeIds, 'HEAD', normalized),
    };
    node.handlers.set('HEAD', derivedHead);
  }

  if (staticKey !== undefined) {
    setStaticWithOptionalHead(state, method, staticKey, handlerEntry, derivedHead);
    collectUriAliases(staticKey, state.caseSensitive, (alias) => {
      setStaticWithOptionalHead(state, method, alias, handlerEntry, derivedHead);
    });
  }

  if (recordIntrospection) {
    state.routeDefinitions.push({
      key: `${method} ${normalized}`,
      method,
      path: normalized,
      metadata: mergedMetadata,
    });
    state.onRouteRegistered?.(method, normalized, combinedMiddleware, mergedMetadata, mountPrefix);
  }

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

export function pushAnyMethodDefinition(
  routeDefinitions: RouteDefinition[],
  normalized: string
): void {
  routeDefinitions.push({
    key: `${HTTP_METHODS[0]} ${normalized}`,
    method: HTTP_METHODS[0],
    path: normalized,
    isAnyMethod: true,
  });
}
