import { compileExecutor, type HandlerEntry, type StaticRouteMap, type TrieNode } from './segment-trie';
import type { Middleware } from '@nextrush/types';

export function sealRouterMiddleware(
  root: TrieNode,
  staticRoutes: StaticRouteMap,
  routerMiddleware: Middleware[]
): void {
  const routerMw = [...routerMiddleware];
  const sealEntry = (entry: HandlerEntry): void => {
    entry.executor = compileExecutor(entry.handler, [...routerMw, ...entry.middleware]);
    entry.directSyncHandler = undefined;
  };

  const walk = (node: TrieNode): void => {
    for (const [, entry] of node.handlers) sealEntry(entry);
    for (const [, child] of node.children) walk(child);
    if (node.constrainedParamChildren) {
      for (const child of node.constrainedParamChildren) walk(child);
    }
    if (node.paramChild) walk(node.paramChild);
    if (node.wildcardChild) walk(node.wildcardChild);
  };

  walk(root);

  for (const [, methodMap] of staticRoutes) {
    for (const [, entry] of methodMap) sealEntry(entry);
  }
}
