export { createRouter, endpoint, Router } from './router';
export { buildCompiledRoutes, createCompiledMatcher } from './compiled-matcher';
export {
  compileParamConstraint,
  constraintKey,
  parseParamSegment,
} from './param-constraints';
export type { ParamConstraintValidator, ParsedParamSegment } from './param-constraints';
export { acceptQuery } from './accept-query';
export type { AcceptQueryOptions } from './accept-query';

export { canonicalizePath, hasDotSegment } from './canonicalize';
export type { CanonicalPathResult, CanonicalPaths } from './canonicalize';
export type { MountDelta } from './composition';

export type { RouteGroup } from './group-router';

export { createNode, methodToId, NodeType, parseSegments } from './segment-trie';
export type { HandlerEntry, ParsedSegment, TrieNode } from './segment-trie';

export { settleHandlerReturn } from '@nextrush/stage/exec';

export type {
  HttpMethod,
  Middleware,
  Route,
  RouteHandler,
  RouteMatch,
  Router as RouterInterface,
  RouterOptions
} from '@nextrush/types';
