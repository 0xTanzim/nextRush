export { createRouter, endpoint, Router } from './router';
export { acceptQuery } from './accept-query';
export type { AcceptQueryOptions } from './accept-query';

export { canonicalizePath, hasDotSegment } from './canonicalize';
export type { CanonicalPathResult, CanonicalPaths } from './canonicalize';

export type { RouteGroup } from './group-router';

export { createNode, NodeType, parseSegments } from './segment-trie';
export type { HandlerEntry, ParsedSegment, TrieNode } from './segment-trie';

export { settleHandlerReturn } from './settle';

export type {
  HttpMethod,
  Middleware,
  Route,
  RouteHandler,
  RouteMatch,
  Router as RouterInterface,
  RouterOptions
} from '@nextrush/types';
