import { DependencyResolutionError } from './errors.js';
import type { AnalyzedDependencyGraph } from './graph-analyzer.js';
import { DISPOSED_SLOT_ARRAYS, compileSlotDisposer } from './lifecycle.js';
import { isDelayedToken, unwrapDelayedToken } from './metadata.js';
import {
  CTX_RESOLVER,
  REG0_RESOLVER,
  REG1_RESOLVER,
  buildArgBindings,
  buildClassThunk,
  buildFactoryThunk,
  getRecordDisposerKind,
  isTokenPotentiallyDisposable,
  makeContainerArgResolver,
  wrapTransientDisposable,
  type RawResolverFn,
} from './thunk-compiler.js';
import {
  CONTAINER,
  type CompiledRoutePlan,
  type Container,
  type RouteAllocationPlan,
  type RoutePlanOptions,
  type RouteScopedResolver,
  type Token,
} from './types.js';

export type SlotDisposerFn = (slots: unknown[]) => void | Promise<void>;

export interface RoutePlannerContext {
  readonly graph: AnalyzedDependencyGraph;
  readonly singletons: ReadonlyMap<Token, unknown>;
  readonly rawResolvers: ReadonlyMap<Token, RawResolverFn>;
  readonly slotIds: ReadonlyMap<Token, number>;
  readonly requestSlotCount: number;
  readonly hasRequestDisposers: boolean;
  readonly hasGraphTransientDisposers: boolean;
  readonly createRawSlots: () => unknown[];
  readonly disposeFullSlots: SlotDisposerFn;
  readonly containerView: Container;
  readonly uninitialized: symbol;
  readonly resolving: symbol;
  readonly emptySlotsFactory: () => unknown[];
  readonly noopDispose: () => void;
  readonly onDisposalError?: (error: Error) => void;
  readonly buildSlotCreator: (slotCount: number, uniqueZeroHandle?: boolean) => () => unknown[];
  readonly wrapSlotMemo: (
    token: Token,
    slotId: number,
    rawFactory: RawResolverFn,
    guardReentrancy: boolean,
  ) => RawResolverFn;
}

/**
 * Data-Oriented per-route DI subgraph planner (v4.5):
 * - Plan A (`none`): 0 slots when only singletons/pure transients are reachable.
 * - Plan B (`tree`): 0 heap slots for tree-shaped request graphs (pure stack construction).
 * - Plan B-SSA-1 / Plan B-SSA-2 (`tree`, 0 slots!): hoists 1 OR 2 shared diamond
 *   request dependencies directly into local stack variables / CPU registers (`reg0`, `reg1`)!
 * - Plan C (`compact`): contiguous local slot array `0..K-1` for multi-root sharing
 *   (Guard + Controller) or `OnRequestEnd` / `Symbol.dispose` cleanup.
 * - Plan D (`full`): full container slot table fallback for dynamic `useFactory(container)`.
 */
export function compileRoutePlanForGraph(
  pctx: RoutePlannerContext,
  rootTokens: readonly Token[],
  planOptions: RoutePlanOptions = {},
): CompiledRoutePlan {
  const {
    graph,
    singletons,
    rawResolvers,
    slotIds,
    requestSlotCount,
    hasRequestDisposers,
    hasGraphTransientDisposers,
    createRawSlots,
    disposeFullSlots,
    containerView,
    uninitialized,
    resolving,
    emptySlotsFactory,
    noopDispose,
    onDisposalError,
    buildSlotCreator,
    wrapSlotMemo,
  } = pctx;
  const { records, depsByToken, delayedTargets, effectiveScopes, usesRequestScope } = graph;

  // O(roots) zero-allocation early exit: skip full subgraph walk when no root uses request scope
  // AND no disposable transient exists anywhere in the graph.
  let rootNeedsRequest = hasGraphTransientDisposers;
  if (!rootNeedsRequest) {
    for (const root of rootTokens) {
      if (records.has(root) && usesRequestScope.get(root)) {
        rootNeedsRequest = true;
        break;
      }
    }
  }
  if (!rootNeedsRequest) {
    return Object.freeze<CompiledRoutePlan>({
      mode: 'none',
      slotCount: 0,
      hasDisposers: false,
      usesContextToken: false,
      contextSlotId: undefined,
      createSlots: emptySlotsFactory,
      getResolver<T>(tok: Token<T>): RouteScopedResolver<T> {
        const r = rawResolvers.get(tok);
        if (!r) throw new DependencyResolutionError(tok);
        return r as RouteScopedResolver<T>;
      },
      disposeSlots: noopDispose,
    });
  }

  const contextToken = planOptions.contextToken;
  const reachable = new Set<Token>();
  const localTopoOrder: Token[] = [];
  const localTopoAdded = new Set<Token>();
  const requestRefCount = new Map<Token, number>();
  const transientVisits = new Map<Token, number>();
  const state = {
    anyUsesRequest: false,
    hasDynamicContainer: false,
    hasDelayedRequest: false,
    hasRouteDisposers: false,
    hasRouteTransientDisposers: false,
    usesContextToken: false,
    requestRootCount: 0,
    singleRequestRoot: undefined as Token | undefined,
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
      // Re-walk transient nodes up to 2 times so request-scoped descendants under
      // diamond transient paths accurately receive refCount >= 2.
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

  // Plan A: No request-scoped tokens or disposers reachable at all (0 slots, 0 disposers).
  if (!state.anyUsesRequest && !state.hasRouteTransientDisposers) {
    return Object.freeze<CompiledRoutePlan>({
      mode: 'none',
      slotCount: 0,
      hasDisposers: false,
      usesContextToken: false,
      contextSlotId: undefined,
      createSlots: emptySlotsFactory,
      getResolver<T>(tok: Token<T>): RouteScopedResolver<T> {
        const r = rawResolvers.get(tok);
        if (!r) throw new DependencyResolutionError(tok);
        return r as RouteScopedResolver<T>;
      },
      disposeSlots: noopDispose,
    });
  }

  // Plan D: Explicit `CONTAINER` injection in request/transient factory -> full slot table.
  if (state.hasDynamicContainer) {
    const ctxSlot =
      contextToken !== undefined && records.has(contextToken)
        ? slotIds.get(contextToken)
        : undefined;
    return Object.freeze<CompiledRoutePlan>({
      mode: 'full',
      slotCount: requestSlotCount,
      hasDisposers: hasRequestDisposers,
      usesContextToken: state.usesContextToken,
      contextSlotId: ctxSlot,
      createSlots: createRawSlots,
      getResolver<T>(tok: Token<T>): RouteScopedResolver<T> {
        const r = rawResolvers.get(tok);
        if (!r) throw new DependencyResolutionError(tok);
        return r as RouteScopedResolver<T>;
      },
      disposeSlots: disposeFullSlots,
    });
  }

  // Identify reachable request-scoped tokens that need deduplication or disposal.
  const sharedTokens: Token[] = [];
  for (const token of localTopoOrder) {
    if (effectiveScopes.get(token) !== 'request') continue;
    if (contextToken !== undefined && token === contextToken) continue;

    const record = records.get(token)!;
    const refs = requestRefCount.get(token) ?? 0;
    const disposable = isTokenPotentiallyDisposable(record);
    if (refs > 1 || disposable || state.hasDelayedRequest) {
      sharedTokens.push(token);
    }
  }

  // Plan B-SSA-1 / Plan B-SSA-2 (v4.5): Single-root 1-or-2 diamond SSA Register Hoisting!
  if (
    state.requestRootCount === 1 &&
    state.singleRequestRoot !== undefined &&
    !state.hasRouteDisposers &&
    !state.hasDelayedRequest &&
    (sharedTokens.length === 1 || sharedTokens.length === 2) &&
    sharedTokens[0] !== state.singleRequestRoot &&
    sharedTokens[1] !== state.singleRequestRoot
  ) {
    const hoisted0 = sharedTokens[0]!;
    const hoisted1 = sharedTokens[1]; // undefined for SSA-1, defined for SSA-2 (topologically after hoisted0)
    const localResolvers = new Map<Token, RawResolverFn>();
    let makeHoisted0: RawResolverFn | undefined;
    let makeHoisted1: RawResolverFn | undefined;

    for (const token of localTopoOrder) {
      const scopeKind = effectiveScopes.get(token)!;

      if (scopeKind === 'singleton') {
        const inst = singletons.get(token);
        localResolvers.set(token, () => inst);
        continue;
      }
      if (contextToken !== undefined && token === contextToken) {
        localResolvers.set(token, CTX_RESOLVER);
        continue;
      }

      const record = records.get(token)!;
      const deps = depsByToken.get(token) ?? [];
      const reg0Tok = token === hoisted0 ? undefined : hoisted0;
      const reg1Tok = token === hoisted0 || token === hoisted1 ? undefined : hoisted1;
      const containerResolver =
        'useClass' in record.provider && deps.some((d) => d.token === CONTAINER)
          ? makeContainerArgResolver(containerView, singletons, localResolvers, true)
          : undefined;
      const bindings = buildArgBindings(
        deps,
        records,
        effectiveScopes,
        singletons,
        localResolvers,
        contextToken,
        reg0Tok,
        reg1Tok,
        undefined,
        containerResolver,
      );

      let rawFactory: RawResolverFn;
      if ('useValue' in record.provider) {
        const val = record.provider.useValue;
        rawFactory = () => val;
      } else if ('useClass' in record.provider) {
        rawFactory = buildClassThunk(
          record.provider.useClass,
          bindings,
          hoisted1 !== undefined && token !== hoisted0 && token !== hoisted1,
        );
      } else {
        rawFactory = buildFactoryThunk(
          token,
          record.provider.useFactory,
          bindings,
          containerView,
          singletons,
          localResolvers,
          true,
          true,
        );
      }
      if (scopeKind === 'transient' && isTokenPotentiallyDisposable(record)) {
        rawFactory = wrapTransientDisposable(rawFactory, !('useClass' in record.provider));
      }

      if (token === hoisted0) {
        makeHoisted0 = rawFactory;
        localResolvers.set(token, REG0_RESOLVER);
      } else if (hoisted1 !== undefined && token === hoisted1) {
        makeHoisted1 = rawFactory;
        localResolvers.set(token, REG1_RESOLVER);
      } else {
        localResolvers.set(token, rawFactory);
      }
    }

    const rawRoot = localResolvers.get(state.singleRequestRoot)!;
    const h0 = makeHoisted0!;
    if (hoisted1 === undefined) {
      localResolvers.set(state.singleRequestRoot, (_slots, ctxValue) => {
        const s0 = h0(undefined, ctxValue);
        return rawRoot(s0, ctxValue);
      });
    } else {
      const h1 = makeHoisted1!;
      localResolvers.set(state.singleRequestRoot, (_slots, ctxValue) => {
        const s0 = h0(undefined, ctxValue);
        const s1 = h1(s0, ctxValue);
        return rawRoot(s0, ctxValue, s1);
      });
    }

    return Object.freeze<CompiledRoutePlan>({
      mode: 'tree',
      slotCount: 0,
      hasDisposers: false,
      usesContextToken: state.usesContextToken,
      contextSlotId: undefined,
      createSlots: emptySlotsFactory,
      getResolver<T>(tok: Token<T>): RouteScopedResolver<T> {
        const r = localResolvers.get(tok) ?? rawResolvers.get(tok);
        if (!r) throw new DependencyResolutionError(tok);
        return r as RouteScopedResolver<T>;
      },
      disposeSlots: noopDispose,
    });
  }

  // Plan B / C: Tree (0 slots) or Compact contiguous per-route slot table (1..K slots).
  const localSlotIds = new Map<Token, number>();
  let localNextSlot = 0;
  for (const token of sharedTokens) {
    localSlotIds.set(token, localNextSlot++);
  }

  const routeDisposableSlotIds: number[] = [];
  const routeDisposableKinds: ('onRequestEnd' | 'asyncDispose' | 'dispose' | 'dynamic')[] = [];
  for (let i = localTopoOrder.length - 1; i >= 0; i--) {
    const token = localTopoOrder[i]!;
    const localId = localSlotIds.get(token);
    if (localId === undefined) continue;
    const record = records.get(token)!;
    if (isTokenPotentiallyDisposable(record)) {
      routeDisposableSlotIds.push(localId);
      routeDisposableKinds.push(getRecordDisposerKind(record));
    }
  }

  const mode: RouteAllocationPlan = localNextSlot === 0 ? 'tree' : 'compact';
  const localResolvers = new Map<Token, RawResolverFn>();

  for (const token of localTopoOrder) {
    const scopeKind = effectiveScopes.get(token)!;

    if (scopeKind === 'singleton') {
      const inst = singletons.get(token);
      localResolvers.set(token, () => inst);
      continue;
    }
    if (contextToken !== undefined && token === contextToken) {
      localResolvers.set(token, CTX_RESOLVER);
      continue;
    }

    const record = records.get(token)!;
    const deps = depsByToken.get(token) ?? [];
    let rawFactory: RawResolverFn;

    if ('useValue' in record.provider) {
      const val = record.provider.useValue;
      rawFactory = () => val;
    } else if ('useClass' in record.provider) {
      const containerResolver = deps.some((d) => d.token === CONTAINER)
        ? makeContainerArgResolver(containerView, singletons, localResolvers, true)
        : undefined;
      const bindings = buildArgBindings(
        deps,
        records,
        effectiveScopes,
        singletons,
        localResolvers,
        contextToken,
        undefined,
        undefined,
        undefined,
        containerResolver,
      );
      rawFactory = buildClassThunk(record.provider.useClass, bindings);
    } else {
      const bindings = buildArgBindings(
        deps,
        records,
        effectiveScopes,
        singletons,
        localResolvers,
        contextToken,
      );
      rawFactory = buildFactoryThunk(
        token,
        record.provider.useFactory,
        bindings,
        containerView,
        singletons,
        localResolvers,
        true,
        true,
      );
    }

    const localSlot = localSlotIds.get(token);
    if (localSlot !== undefined) {
      const guardReentrancy =
        delayedTargets.has(token) || deps.some((d) => isDelayedToken(d.token));
      localResolvers.set(token, wrapSlotMemo(token, localSlot, rawFactory, guardReentrancy));
    } else if (scopeKind === 'transient' && isTokenPotentiallyDisposable(record)) {
      localResolvers.set(token, wrapTransientDisposable(rawFactory, !('useClass' in record.provider)));
    } else {
      localResolvers.set(token, rawFactory);
    }
  }

  const createLocalSlots = buildSlotCreator(localNextSlot, state.hasRouteTransientDisposers);
  const hasCompactDisposers =
    routeDisposableSlotIds.length > 0 || state.hasRouteTransientDisposers;
  const compiledDisposer = hasCompactDisposers
    ? compileSlotDisposer(
        routeDisposableSlotIds,
        routeDisposableKinds,
        uninitialized,
        resolving,
        state.hasDelayedRequest,
        onDisposalError,
        state.hasRouteTransientDisposers,
      )
    : noopDispose;
  let disposeLocal: SlotDisposerFn;
  if (!hasCompactDisposers) {
    disposeLocal = noopDispose;
  } else if (
    !state.hasDelayedRequest &&
    !state.hasRouteTransientDisposers &&
    localNextSlot === routeDisposableSlotIds.length
  ) {
    disposeLocal = compiledDisposer;
  } else if (!state.hasDelayedRequest) {
    disposeLocal = (slots: unknown[]): void | Promise<void> => {
      try {
        const res = compiledDisposer(slots);
        if (res !== undefined && typeof res.then === 'function') {
          return res.finally(() => {
            slots.fill(uninitialized);
          });
        }
        slots.fill(uninitialized);
        return undefined;
      } catch (err) {
        slots.fill(uninitialized);
        throw err;
      }
    };
  } else {
    disposeLocal = (slots: unknown[]): void | Promise<void> => {
      if (!Array.isArray(slots) || DISPOSED_SLOT_ARRAYS.has(slots)) return undefined;
      try {
        const res = compiledDisposer(slots);
        if (res !== undefined && typeof res.then === 'function') {
          return res.finally(() => {
            slots.fill(uninitialized);
            DISPOSED_SLOT_ARRAYS.add(slots);
          });
        }
        slots.fill(uninitialized);
        DISPOSED_SLOT_ARRAYS.add(slots);
        return undefined;
      } catch (err) {
        slots.fill(uninitialized);
        DISPOSED_SLOT_ARRAYS.add(slots);
        throw err;
      }
    };
  }

  return Object.freeze<CompiledRoutePlan>({
    mode,
    slotCount: localNextSlot,
    hasDisposers: hasCompactDisposers,
    usesContextToken: state.usesContextToken,
    contextSlotId: undefined,
    createSlots: createLocalSlots,
    getResolver<T>(tok: Token<T>): RouteScopedResolver<T> {
      const r = localResolvers.get(tok) ?? rawResolvers.get(tok);
      if (!r) throw new DependencyResolutionError(tok);
      return r as RouteScopedResolver<T>;
    },
    disposeSlots: disposeLocal,
  });
}
