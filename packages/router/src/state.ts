import type { Middleware, RouteDefinition, RouterOptions } from '@nextrush/types';
import type { HandlerEntry, StaticRouteMap, TrieNode } from './segment-trie';
import type { RegistrationState } from './registration';
import type { MatchState } from './match-route';
import { createRouteIdTable } from './route-id';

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
  routeDefinitions: RouteDefinition[],
  routerMiddleware: Middleware[]
): RegistrationState & MatchState {
  return {
    root,
    staticRoutes,
    staticGet: new Map<string, HandlerEntry>(),
    staticPost: new Map<string, HandlerEntry>(),
    routeDefinitions,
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
