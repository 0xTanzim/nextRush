import { CONTAINER, type InjectionDescriptor, type Scope, type Token } from './types.js';
import type { ProviderRecord } from './graph-analyzer.js';
import { isDelayedToken, unwrapDelayedToken } from './metadata.js';
import { isTokenPotentiallyDisposable } from './thunk-compiler.js';

export interface ReachabilityState {
  anyUsesRequest: boolean;
  usesContextToken: boolean;
  hasRouteDisposers: boolean;
  hasRouteTransientDisposers: boolean;
  hasDynamicContainer: boolean;
  hasDelayedRequest: boolean;
  requestRootCount: number;
  singleRequestRoot: Token | undefined;
}

export interface CollectReachableResult {
  readonly state: ReachabilityState;
  readonly reachable: Set<Token>;
  readonly requestRefCount: Map<Token, number>;
  readonly localTopoOrder: Token[];
}

export function collectReachableForRoute(
  rootTokens: readonly Token[],
  contextToken: Token | undefined,
  records: ReadonlyMap<Token, ProviderRecord>,
  effectiveScopes: ReadonlyMap<Token, Scope>,
  usesRequestScope: ReadonlyMap<Token, boolean>,
  depsByToken: ReadonlyMap<Token, readonly InjectionDescriptor<unknown>[]>,
): CollectReachableResult {
  const reachable = new Set<Token>();
  const requestRefCount = new Map<Token, number>();
  const transientVisits = new Map<Token, number>();
  const localTopoAdded = new Set<Token>();
  const localTopoOrder: Token[] = [];

  const state: ReachabilityState = {
    anyUsesRequest: false,
    usesContextToken: false,
    hasRouteDisposers: false,
    hasRouteTransientDisposers: false,
    hasDynamicContainer: false,
    hasDelayedRequest: false,
    requestRootCount: 0,
    singleRequestRoot: undefined,
  };

  const visitReachable = (token: Token): void => {
    if (!records.has(token)) return;
    const scope = effectiveScopes.get(token)!;
    if (usesRequestScope.get(token)) {
      state.anyUsesRequest = true;
    }
    if (contextToken !== undefined && token === contextToken) {
      state.usesContextToken = true;
    }
    if (scope === 'request') {
      const nextCount = (requestRefCount.get(token) ?? 0) + 1;
      requestRefCount.set(token, nextCount);
      if (reachable.has(token)) return;
      reachable.add(token);
    } else if (scope === 'transient') {
      const visits = (transientVisits.get(token) ?? 0) + 1;
      transientVisits.set(token, visits);
      reachable.add(token);
      if (visits > 2) return;
    } else {
      if (reachable.has(token)) return;
      reachable.add(token);
      if (!localTopoAdded.has(token)) {
        localTopoAdded.add(token);
        localTopoOrder.push(token);
      }
      return;
    }

    const record = records.get(token)!;
    if (scope === 'request' && isTokenPotentiallyDisposable(record)) {
      state.hasRouteDisposers = true;
    } else if (scope === 'transient' && isTokenPotentiallyDisposable(record)) {
      state.hasRouteTransientDisposers = true;
      state.hasRouteDisposers = true;
    }

    const deps = depsByToken.get(token) ?? [];
    for (const dep of deps) {
      const delayed = isDelayedToken(dep.token);
      const target = delayed ? unwrapDelayedToken(dep.token) : dep.token;
      if (target === CONTAINER) {
        state.hasDynamicContainer = true;
        state.anyUsesRequest = true;
        continue;
      }
      if (!records.has(target)) continue;
      if (delayed && effectiveScopes.get(target) !== 'singleton') {
        state.hasDelayedRequest = true;
      }
      visitReachable(target);
    }

    if (!localTopoAdded.has(token)) {
      localTopoAdded.add(token);
      localTopoOrder.push(token);
    }
  };

  for (const root of rootTokens) {
    if (records.has(root) && usesRequestScope.get(root)) {
      state.requestRootCount++;
      state.singleRequestRoot = root;
    }
    visitReachable(root);
  }

  return { state, reachable, requestRefCount, localTopoOrder };
}
