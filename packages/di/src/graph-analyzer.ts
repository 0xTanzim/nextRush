import {
  CircularDependencyError,
  DependencyResolutionError,
  InvalidProviderError,
  ModuleVisibilityError,
  formatToken,
} from './errors.js';
import { isOnInit } from './lifecycle.js';
import {
  isDelayedToken,
  normalizeDependencySpec,
  readDependencies,
  unwrapDelayedToken,
} from './metadata.js';
import {
  CONTAINER,
  type InjectionDescriptor,
  type ModuleVisibilityNode,
  type Provider,
  type Scope,
  type Token,
} from './types.js';

export interface ProviderRecord {
  readonly token: Token;
  readonly provider: Provider;
  readonly declaredScope: Scope;
  readonly lazy?: boolean;
}

export interface AnalyzedDependencyGraph {
  readonly records: ReadonlyMap<Token, ProviderRecord>;
  readonly topoOrder: readonly Token[];
  readonly depsByToken: ReadonlyMap<Token, readonly InjectionDescriptor[]>;
  readonly delayedTargets: ReadonlySet<Token>;
  readonly effectiveScopes: ReadonlyMap<Token, Scope>;
  readonly usesRequestScope: ReadonlyMap<Token, boolean>;
  readonly lazySingletons: ReadonlySet<Token>;
}

export function validateProvider(token: Token, provider: unknown): void {
  if (!provider || typeof provider !== 'object') {
    throw new InvalidProviderError(token, 'provider must be an object');
  }
  const candidate = provider as Record<string, unknown>;
  const hasClass = 'useClass' in candidate && candidate.useClass !== undefined;
  const hasValue = 'useValue' in candidate;
  const hasFactory = 'useFactory' in candidate && candidate.useFactory !== undefined;
  const count = Number(hasClass) + Number(hasValue) + Number(hasFactory);

  if (count !== 1) {
    throw new InvalidProviderError(
      token,
      `expected exactly one of useClass, useValue, or useFactory (received ${String(count)})`,
    );
  }
  if (hasClass && typeof candidate.useClass !== 'function') {
    throw new InvalidProviderError(token, 'useClass must be a constructable class');
  }
  if (hasFactory && typeof candidate.useFactory !== 'function') {
    throw new InvalidProviderError(token, 'useFactory must be a function');
  }
}

export function getProviderDependencies(record: ProviderRecord): readonly InjectionDescriptor[] {
  const { provider } = record;
  if ('useClass' in provider) {
    return readDependencies(provider.useClass);
  }
  if ('useFactory' in provider && Array.isArray(provider.inject)) {
    return provider.inject.map(normalizeDependencySpec);
  }
  return [];
}

export interface ModuleVisibilityValidationOptions {
  readonly overrideTokens?: readonly Token[];
  readonly appPipelineConsumers?: readonly Token[];
  readonly defaultProviderTokens?: ReadonlySet<Token>;
}

export function validateModuleVisibility(
  modules: readonly ModuleVisibilityNode[],
  records: ReadonlyMap<Token, ProviderRecord>,
  options?: ModuleVisibilityValidationOptions,
): void {
  const allModules = new Set<ModuleVisibilityNode>();
  const visit = (mod: ModuleVisibilityNode): void => {
    if (allModules.has(mod)) return;
    allModules.add(mod);
    if (mod.imports) {
      for (const imp of mod.imports) {
        visit(imp);
      }
    }
    if (mod.exportedModules) {
      for (const expMod of mod.exportedModules) {
        visit(expMod);
      }
    }
  };
  for (const mod of modules) {
    visit(mod);
  }

  const overrideSet = new Set<Token>(options?.overrideTokens ?? []);
  const tokenOwners = new Map<Token, Set<string>>();
  const exportedByModule = new Map<string, Set<Token>>();

  const collectTransitiveExports = (
    mod: ModuleVisibilityNode,
    seen = new Set<ModuleVisibilityNode>(),
  ): Set<Token> => {
    const out = new Set<Token>(mod.exports ?? []);
    if (seen.has(mod)) return out;
    seen.add(mod);
    for (const expMod of mod.exportedModules ?? []) {
      for (const tok of collectTransitiveExports(expMod, seen)) {
        out.add(tok);
      }
    }
    return out;
  };

  for (const mod of allModules) {
    exportedByModule.set(mod.name, collectTransitiveExports(mod));
    const ownedTokens = [...(mod.providers ?? []), ...(mod.controllers ?? [])];
    for (const token of ownedTokens) {
      if (overrideSet.has(token)) continue;
      let owners = tokenOwners.get(token);
      if (!owners) {
        owners = new Set();
        tokenOwners.set(token, owners);
      }
      owners.add(mod.name);
    }
  }

  const assertVisible = (
    modName: string,
    consumerToken: Token,
    targetToken: Token,
    visible: ReadonlySet<Token>,
    importedNames: ReadonlySet<string>,
  ): void => {
    if (visible.has(targetToken)) return;
    const owners = tokenOwners.get(targetToken);
    if (!owners || owners.size === 0) return;
    const providerModName = owners.values().next().value!;
    const isExportedByOwner = Boolean(exportedByModule.get(providerModName)?.has(targetToken));
    const isOwnerImported = importedNames.has(providerModName);
    const reason = isOwnerImported || !isExportedByOwner ? 'not-exported' : 'not-imported';
    throw new ModuleVisibilityError(modName, consumerToken, providerModName, targetToken, reason);
  };

  const globalVisible = new Set<Token>();
  const globalModules = Array.from(allModules).filter((m) => m.global);
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const mod of globalModules) {
      const modLocalVisible = new Set<Token>(globalVisible);
      for (const t of mod.providers ?? []) modLocalVisible.add(t);
      for (const t of mod.controllers ?? []) modLocalVisible.add(t);
      for (const imp of mod.imports ?? []) {
        for (const exp of exportedByModule.get(imp.name) ?? []) {
          modLocalVisible.add(exp);
        }
      }
      for (const expToken of exportedByModule.get(mod.name) ?? []) {
        if (!globalVisible.has(expToken) && modLocalVisible.has(expToken)) {
          globalVisible.add(expToken);
          progressed = true;
        }
      }
    }
  }
  for (const mod of globalModules) {
    const modLocalVisible = new Set<Token>(globalVisible);
    for (const t of mod.providers ?? []) modLocalVisible.add(t);
    for (const t of mod.controllers ?? []) modLocalVisible.add(t);
    const modImportedNames = new Set<string>();
    for (const imp of mod.imports ?? []) {
      modImportedNames.add(imp.name);
      for (const exp of exportedByModule.get(imp.name) ?? []) {
        modLocalVisible.add(exp);
      }
    }
    for (const expToken of mod.exports ?? []) {
      assertVisible(mod.name, expToken, expToken, modLocalVisible, modImportedNames);
    }
  }

  const rootVisible = new Set<Token>(globalVisible);
  for (const rootMod of modules) {
    for (const t of rootMod.providers ?? []) rootVisible.add(t);
    for (const t of rootMod.controllers ?? []) rootVisible.add(t);
    for (const imp of rootMod.imports ?? []) {
      for (const exp of exportedByModule.get(imp.name) ?? []) {
        rootVisible.add(exp);
      }
    }
  }

  for (const mod of allModules) {
    const visible = new Set<Token>(globalVisible);
    for (const t of mod.providers ?? []) visible.add(t);
    for (const t of mod.controllers ?? []) visible.add(t);

    const importedNames = new Set<string>();
    for (const imp of mod.imports ?? []) {
      importedNames.add(imp.name);
      for (const exp of exportedByModule.get(imp.name) ?? []) {
        visible.add(exp);
      }
    }

    for (const expToken of mod.exports ?? []) {
      assertVisible(mod.name, expToken, expToken, visible, importedNames);
    }

    for (const pipelineToken of mod.pipelineConsumers ?? []) {
      assertVisible(mod.name, pipelineToken, pipelineToken, visible, importedNames);
    }

    const consumers = [
      ...(mod.providers ?? []),
      ...(mod.controllers ?? []),
      ...(mod.pipelineConsumers ?? []),
    ];
    for (const consumerToken of consumers) {
      const record = records.get(consumerToken);
      if (!record) continue;
      const deps = getProviderDependencies(record);
      for (const dep of deps) {
        const rawToken = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
        if (rawToken === CONTAINER) continue;
        assertVisible(mod.name, consumerToken, rawToken, visible, importedNames);
      }
    }
  }

  const rootImportedNames = new Set<string>();
  for (const rootMod of modules) {
    for (const imp of rootMod.imports ?? []) {
      rootImportedNames.add(imp.name);
    }
  }
  const rootLabel = modules[0]?.name ?? '<App>';
  for (const consumerToken of options?.appPipelineConsumers ?? []) {
    assertVisible(rootLabel, consumerToken, consumerToken, rootVisible, rootImportedNames);
    const record = records.get(consumerToken);
    if (!record) continue;
    for (const dep of getProviderDependencies(record)) {
      const rawToken = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
      if (rawToken === CONTAINER) continue;
      assertVisible(rootLabel, consumerToken, rawToken, rootVisible, rootImportedNames);
    }
  }

  if (options?.defaultProviderTokens && options.defaultProviderTokens.size > 0) {
    const emptyImports = new Set<string>();
    for (const defTok of options.defaultProviderTokens) {
      const record = records.get(defTok);
      if (!record) continue;
      for (const dep of getProviderDependencies(record)) {
        const rawToken = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
        if (rawToken === CONTAINER) continue;
        assertVisible('<DefaultTokenProvider>', defTok, rawToken, globalVisible, emptyImports);
      }
    }
  }
}

export function analyzeDependencyGraph(
  records: ReadonlyMap<Token, ProviderRecord>,
  strictScopes: 'bubble' | 'error' = 'bubble',
  lazySingletonsMode = false,
): AnalyzedDependencyGraph {
  const state = new Map<Token, 0 | 1 | 2>();
  const activeChain: Token[] = [];
  const topoOrder: Token[] = [];
  const depsByToken = new Map<Token, readonly InjectionDescriptor[]>();
  const delayedTargets = new Set<Token>();

  const dfs = (token: Token): void => {
    const visitState = state.get(token) ?? 0;
    if (visitState === 2) return;
    if (visitState === 1) {
      const cycleStart = activeChain.indexOf(token);
      const cycleTokens = [...activeChain.slice(cycleStart), token].map(formatToken);
      throw new CircularDependencyError(cycleTokens);
    }

    const record = records.get(token);
    if (!record) {
      throw new DependencyResolutionError(token, activeChain.map(formatToken));
    }

    state.set(token, 1);
    activeChain.push(token);

    const deps = getProviderDependencies(record);
    depsByToken.set(token, deps);

    for (const dep of deps) {
      const delayed = isDelayedToken(dep.token);
      const targetToken = delayed ? unwrapDelayedToken(dep.token) : dep.token;
      if (targetToken === CONTAINER) continue;

      if (!records.has(targetToken)) {
        if (dep.optional) continue;
        throw new DependencyResolutionError(targetToken, activeChain.map(formatToken));
      }

      if (delayed) {
        delayedTargets.add(targetToken);
      } else {
        dfs(targetToken);
      }
    }

    activeChain.pop();
    state.set(token, 2);
    topoOrder.push(token);
  };

  for (const token of records.keys()) {
    dfs(token);
  }

  const dependents = new Map<Token, Token[]>();
  for (const [token, deps] of depsByToken) {
    for (const dep of deps) {
      const targetToken = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
      if (targetToken === CONTAINER || !records.has(targetToken)) continue;
      let list = dependents.get(targetToken);
      if (list === undefined) {
        list = [];
        dependents.set(targetToken, list);
      }
      list.push(token);
    }
  }

  const effectiveScopes = new Map<Token, Scope>();
  const usesRequestScope = new Map<Token, boolean>();
  const queue: Token[] = [];
  for (const [token, record] of records) {
    effectiveScopes.set(token, record.declaredScope);
    const isReq = record.declaredScope === 'request';
    usesRequestScope.set(token, isReq);
    if (isReq) queue.push(token);
  }

  for (const targetToken of queue) {
    const parents = dependents.get(targetToken);
    if (parents === undefined) continue;
    for (const token of parents) {
      if (usesRequestScope.get(token)) continue;
      const record = records.get(token)!;
      if (record.declaredScope === 'singleton') {
        if (strictScopes === 'error') {
          throw new InvalidProviderError(
            token,
            `singleton cannot depend on request-scoped token ${formatToken(targetToken)} when strictScopes='error'`,
          );
        }
        effectiveScopes.set(token, 'request');
      }
      usesRequestScope.set(token, true);
      queue.push(token);
    }
  }

  const lazySingletons = new Set<Token>();
  const reachesLazy = new Set<Token>();
  const explicitLazyQueue: Token[] = [];
  for (const [token, record] of records) {
    if (effectiveScopes.get(token) !== 'singleton') continue;
    if (record.lazy === true) {
      lazySingletons.add(token);
      reachesLazy.add(token);
      explicitLazyQueue.push(token);
    }
  }
  for (const targetToken of explicitLazyQueue) {
    const parents = dependents.get(targetToken);
    if (parents === undefined) continue;
    for (const parent of parents) {
      if (reachesLazy.has(parent)) continue;
      const parentScope = effectiveScopes.get(parent);
      if (parentScope === 'request') continue;
      reachesLazy.add(parent);
      if (parentScope === 'singleton') lazySingletons.add(parent);
      explicitLazyQueue.push(parent);
    }
  }

  if (lazySingletonsMode) {
    const eagerRequired = new Set<Token>();
    const eagerQueue: Token[] = [];
    for (const [token, record] of records) {
      if (effectiveScopes.get(token) !== 'singleton' || lazySingletons.has(token)) continue;
      const isClassInit = 'useClass' in record.provider && isOnInit(record.provider.useClass.prototype);
      const isAsyncFact =
        'useFactory' in record.provider &&
        (record.provider.useFactory as { constructor?: { name?: string } }).constructor?.name ===
          'AsyncFunction';
      if (isClassInit || isAsyncFact) {
        eagerRequired.add(token);
        eagerQueue.push(token);
      }
    }
    for (const token of eagerQueue) {
      const deps = depsByToken.get(token);
      if (deps === undefined) continue;
      for (const dep of deps) {
        const targetToken = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
        if (
          targetToken === CONTAINER ||
          effectiveScopes.get(targetToken) !== 'singleton' ||
          eagerRequired.has(targetToken) ||
          lazySingletons.has(targetToken)
        ) {
          continue;
        }
        eagerRequired.add(targetToken);
        eagerQueue.push(targetToken);
      }
    }
    for (const token of records.keys()) {
      if (effectiveScopes.get(token) !== 'singleton') continue;
      if (!eagerRequired.has(token) && !lazySingletons.has(token)) {
        lazySingletons.add(token);
      }
    }
  }

  return {
    records,
    topoOrder,
    depsByToken,
    delayedTargets,
    effectiveScopes,
    usesRequestScope,
    lazySingletons,
  };
}
