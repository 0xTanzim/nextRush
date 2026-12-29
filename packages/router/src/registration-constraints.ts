import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type {
  HttpMethod,
  MetadataContribution,
  Middleware,
  RouteEntry,
  RouteMetadata,
} from '@nextrush/types';
import {
  ACCEPT_QUERY_FACTORY,
  ACCEPT_QUERY_GUARD,
  ACCEPT_QUERY_OPTIONS,
  type AcceptQueryGuardFactory,
  type AcceptQueryOptions,
} from './accept-query-symbols';
import { EMPTY_HANDLERS, type HandlerEntry, type TrieNode } from './compiled-trie';
import { RouterError } from './errors';
import { allocRouteId, type RouteIdTable } from './route-id';
import { mergeContributions, readContribution } from './route-metadata';

export interface CollectedRouteHandlers {
  readonly combinedMiddleware: Middleware[];
  readonly finalHandler: Middleware;
  readonly mergedMetadata: RouteMetadata | undefined;
}

export function collectRouteHandlers(
  method: HttpMethod,
  normalized: string,
  middleware: readonly Middleware[],
  entries: readonly RouteEntry[],
  emptyMiddleware: Middleware[]
): CollectedRouteHandlers {
  const contributions: MetadataContribution[] = [];
  const baseMiddleware: Middleware[] = [];
  const functions: Middleware[] = [];
  let acceptQueryAllowEmptyBody = false;
  let firstAcceptQueryInFunctions = -1;
  let hasAcceptQueryMiddleware = false;
  let acceptQueryFactory: AcceptQueryGuardFactory | undefined;

  for (const mw of middleware) {
    const carrier = mw as unknown as Partial<Record<symbol, unknown>>;
    const contribution = carrier[ROUTE_METADATA] as MetadataContribution | undefined;
    if (contribution) contributions.push(contribution);
    if (carrier[ACCEPT_QUERY_GUARD] === true) {
      hasAcceptQueryMiddleware = true;
      if (acceptQueryFactory === undefined && typeof carrier[ACCEPT_QUERY_FACTORY] === 'function') {
        acceptQueryFactory = carrier[ACCEPT_QUERY_FACTORY] as AcceptQueryGuardFactory;
      }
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
        if (acceptQueryFactory === undefined && typeof carrier[ACCEPT_QUERY_FACTORY] === 'function') {
          acceptQueryFactory = carrier[ACCEPT_QUERY_FACTORY] as AcceptQueryGuardFactory;
        }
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
    acceptQueryFactory !== undefined &&
    mergedMetadata?.acceptQuery !== undefined &&
    mergedMetadata.acceptQuery.length > 0
  ) {
    const guard = acceptQueryFactory(mergedMetadata.acceptQuery, {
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
        : emptyMiddleware;

  return { combinedMiddleware, finalHandler, mergedMetadata };
}

export function attachDerivedHeadIfMissing(
  node: TrieNode,
  method: HttpMethod,
  normalized: string,
  handlerEntry: HandlerEntry,
  routeIds: RouteIdTable | undefined
): HandlerEntry | undefined {
  if (method !== 'GET' || node._h !== undefined || node.handlers.has('HEAD')) return undefined;
  const derivedRouteId = allocRouteId(routeIds, 'HEAD', normalized);
  const derivedHead: HandlerEntry = {
    handler: handlerEntry.handler,
    middleware: handlerEntry.middleware,
    autoHead: true,
    autoHeadSource: handlerEntry,
    metadata: undefined,
    routeId: derivedRouteId,
    routePattern: handlerEntry.routePattern,
    precedence: undefined,
    mountPrefix: handlerEntry.mountPrefix,
    mountOrdinal: handlerEntry.mountOrdinal,
    params: handlerEntry.params,
    isWildcard: handlerEntry.isWildcard,
    origin: handlerEntry.origin,
    groupPrefix: handlerEntry.groupPrefix,
    isAnyMethod: handlerEntry.isAnyMethod,
  };
  node._h = derivedHead;
  if (node.handlers !== EMPTY_HANDLERS) node.handlers.set('HEAD', derivedHead);
  return derivedHead;
}
