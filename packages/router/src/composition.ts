import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type { HttpMethod, Middleware, RouteEntry, RouteMetadata, RouteMetaMarker } from '@nextrush/types';
import { FLAG_ALIAS, type TrieNode } from './compiled-trie';

export type AddRouteFn = (
  method: HttpMethod,
  path: string,
  entries: RouteEntry[],
  middleware: Middleware[],
  innerMountPrefix?: string
) => void;

export interface MountDelta {
  patterns: string[];
  ordinals?: number[];
}

export const composeMountPrefix = (
  outer: string | undefined,
  inner: string | undefined
): string | undefined =>
  inner === undefined || inner === '/'
    ? outer
    : outer === undefined || outer === '/'
      ? inner
      : outer + inner;

function metadataMarker(metadata: RouteMetadata): RouteMetaMarker {
  return { [ROUTE_METADATA]: metadata };
}

export function copyRoutes(
  node: TrieNode,
  prefix: string,
  segments: string[],
  subRouterMiddleware: Middleware[],
  addRoute: AddRouteFn
): void {
  const entries =
    node.handlers.size > 0
      ? node.handlers
      : node.getEntry !== undefined || node._h !== undefined || node.postEntry !== undefined
        ? ([
            ...(node.getEntry !== undefined ? ([['GET', node.getEntry]] as const) : []),
            ...(node._h !== undefined ? ([['HEAD', node._h]] as const) : []),
            ...(node.postEntry !== undefined ? ([['POST', node.postEntry]] as const) : []),
          ] as readonly (readonly [HttpMethod, NonNullable<TrieNode['getEntry']>])[])
        : undefined;

  if (entries !== undefined) {
    for (const [method, entry] of entries) {
      if (entry.autoHead) continue;
      const basePath = prefix + '/' + segments.join('/');
      const path =
        entry.routePattern.length > 1 &&
        entry.routePattern.endsWith('/') &&
        !entry.routePattern.endsWith('/*') &&
        !basePath.endsWith('/')
          ? basePath + '/'
          : basePath;
      const combined =
        subRouterMiddleware.length > 0
          ? [...subRouterMiddleware, ...entry.middleware]
          : entry.middleware;
      const copiedEntries: RouteEntry[] = entry.metadata
        ? [entry.handler, metadataMarker(entry.metadata)]
        : [entry.handler];
      addRoute(method, path || '/', copiedEntries, combined, entry.mountPrefix);
    }
  }

  const childCount = node.children.size;
  if (childCount > 0) {
    const needsDedup =
      childCount > 1 && (node._f === undefined || (node._f & FLAG_ALIAS) !== 0);
    const visited = needsDedup ? new Set<TrieNode>() : undefined;
    for (const [, child] of node.children) {
      if (visited !== undefined) {
        if (visited.has(child)) continue;
        visited.add(child);
      }
      copyRoutes(child, prefix, [...segments, child.segment], subRouterMiddleware, addRoute);
    }
  } else if (node._c !== undefined) {
    copyRoutes(
      node._c,
      prefix,
      [...segments, node._c.segment],
      subRouterMiddleware,
      addRoute
    );
  }

  if (node.constrainedParamChildren) {
    for (const child of node.constrainedParamChildren) {
      copyRoutes(child, prefix, [...segments, child.segment], subRouterMiddleware, addRoute);
    }
  }

  if (node.paramChild) {
    copyRoutes(
      node.paramChild,
      prefix,
      [...segments, node.paramChild.segment],
      subRouterMiddleware,
      addRoute
    );
  }

  if (node.wildcardChild) {
    copyRoutes(node.wildcardChild, prefix, [...segments, '*'], subRouterMiddleware, addRoute);
  }
}
