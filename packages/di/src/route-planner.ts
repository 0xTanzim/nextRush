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
  wrapResolutionChain,
  wrapTransientDisposable,
  type RawResolverFn,
  type ResolutionChains,
} from './thunk-compiler.js';
import {
  CONTAINER,
  type CompiledRoutePlan,
  type Container,
  type InstanceVisitor,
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
  readonly resolutionChains: ResolutionChains;
  readonly uninitialized: symbol;
  readonly resolving: symbol;
  readonly emptySlotsFactory: () => unknown[];
  readonly noopDispose: () => void;
  readonly onDisposalError?: (error: Error) => void;
  readonly instanceVisitor?: InstanceVisitor;
  readonly buildSlotCreator: (slotCount: number, uniqueZeroHandle?: boolean) => () => unknown[];
  readonly wrapSlotMemo: (
    token: Token,
    slotId: number,
    rawFactory: RawResolverFn,
    guardReentrancy: boolean,
  ) => RawResolverFn;
}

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
    resolutionChains,
    uninitialized,
    resolving,
    emptySlotsFactory,
    noopDispose,
    onDisposalError,
    instanceVisitor,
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
    const hoisted1 = sharedTokens[1];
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
          ? makeContainerArgResolver(
              containerView,
              singletons,
              localResolvers,
              true,
              resolutionChains,
            )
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
          resolutionChains,
        );
      }
      if (instanceVisitor !== undefined) {
        const providerKind: 'class' | 'factory' | 'value' = 'useClass' in record.provider
          ? 'class'
          : 'useFactory' in record.provider
            ? 'factory'
            : 'value';
        const meta = {
          token,
          scope: scopeKind,
          providerKind,
          ...('useClass' in record.provider ? { target: record.provider.useClass } : {}),
        };
        if (instanceVisitor.match === undefined || instanceVisitor.match(meta)) {
          const inner = rawFactory;
          rawFactory = (slots, ctxValue) => instanceVisitor.visit(inner(slots, ctxValue), meta);
        }
      }
      if (scopeKind === 'transient' && isTokenPotentiallyDisposable(record)) {
        rawFactory = wrapTransientDisposable(rawFactory, !('useClass' in record.provider));
      }
      rawFactory = wrapResolutionChain(token, rawFactory, resolutionChains);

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
        ? makeContainerArgResolver(
            containerView,
            singletons,
            localResolvers,
            true,
            resolutionChains,
          )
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
        resolutionChains,
      );
    }

    if (instanceVisitor !== undefined) {
      const providerKind: 'class' | 'factory' | 'value' = 'useClass' in record.provider
        ? 'class'
        : 'useFactory' in record.provider
          ? 'factory'
          : 'value';
      const meta = {
        token,
        scope: scopeKind,
        providerKind,
        ...('useClass' in record.provider ? { target: record.provider.useClass } : {}),
      };
      if (instanceVisitor.match === undefined || instanceVisitor.match(meta)) {
        const inner = rawFactory;
        rawFactory = (slots, ctxValue) => instanceVisitor.visit(inner(slots, ctxValue), meta);
      }
    }

    const localSlot = localSlotIds.get(token);
    if (scopeKind === 'transient' && isTokenPotentiallyDisposable(record)) {
      rawFactory = wrapTransientDisposable(rawFactory, !('useClass' in record.provider));
    }
    rawFactory = wrapResolutionChain(token, rawFactory, resolutionChains);

    if (localSlot !== undefined) {
      const guardReentrancy =
        delayedTargets.has(token) || deps.some((d) => isDelayedToken(d.token));
      localResolvers.set(token, wrapSlotMemo(token, localSlot, rawFactory, guardReentrancy));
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
