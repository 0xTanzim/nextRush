import {
  CircularDependencyError,
  DependencyResolutionError,
  InvalidProviderError,
  ModuleVisibilityError,
  formatToken,
} from './errors.js';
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
}

export interface AnalyzedDependencyGraph {
  readonly records: ReadonlyMap<Token, ProviderRecord>;
  readonly topoOrder: readonly Token[];
  readonly depsByToken: ReadonlyMap<Token, readonly InjectionDescriptor[]>;
  readonly delayedTargets: ReadonlySet<Token>;
  readonly effectiveScopes: ReadonlyMap<Token, Scope>;
  readonly usesRequestScope: ReadonlyMap<Token, boolean>;
}

/**
 * Validates that provider object has exactly one of useClass, useValue, or useFactory.
 */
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

/**
 * Extracts normalized dependency descriptors for any registered provider record.
 */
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

/**
 * Enforces `@Module({ imports, providers, exports, controllers })` encapsulation
 * once at boot time (0 ns hot-path overhead), including preventing modules from
 * smuggling/re-exporting unexported private tokens from other modules.
 */
export function validateModuleVisibility(
  modules: readonly ModuleVisibilityNode[],
  records: ReadonlyMap<Token, ProviderRecord>,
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
  };
  for (const mod of modules) {
    visit(mod);
  }

  const tokenOwners = new Map<Token, Set<string>>();
  const exportedByModule = new Map<string, Set<Token>>();

  for (const mod of allModules) {
    exportedByModule.set(mod.name, new Set<Token>(mod.exports ?? []));
    const ownedTokens = [...(mod.providers ?? []), ...(mod.controllers ?? [])];
    for (const token of ownedTokens) {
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
    const providerModName = Array.from(owners)[0]!;
    const isExportedByOwner = Boolean(exportedByModule.get(providerModName)?.has(targetToken));
    const isOwnerImported = importedNames.has(providerModName);
    const reason = isOwnerImported || !isExportedByOwner ? 'not-exported' : 'not-imported';
    throw new ModuleVisibilityError(modName, consumerToken, providerModName, targetToken, reason);
  };

  const globalVisible = new Set<Token>();
  for (const mod of allModules) {
    if (!mod.global) continue;
    const modLocalVisible = new Set<Token>();
    for (const t of mod.providers ?? []) modLocalVisible.add(t);
    for (const t of mod.controllers ?? []) modLocalVisible.add(t);
    const modImportedNames = new Set<string>();
    for (const imp of mod.imports ?? []) {
      modImportedNames.add(imp.name);
      for (const exp of imp.exports ?? []) {
        modLocalVisible.add(exp);
      }
    }
    for (const expToken of mod.exports ?? []) {
      assertVisible(mod.name, expToken, expToken, modLocalVisible, modImportedNames);
      globalVisible.add(expToken);
    }
  }

  for (const mod of allModules) {
    const visible = new Set<Token>(globalVisible);
    for (const t of mod.providers ?? []) visible.add(t);
    for (const t of mod.controllers ?? []) visible.add(t);

    const importedNames = new Set<string>();
    for (const imp of mod.imports ?? []) {
      importedNames.add(imp.name);
      for (const exp of imp.exports ?? []) {
        visible.add(exp);
      }
    }

    // Prevent smuggling private tokens from another module via re-export.
    for (const expToken of mod.exports ?? []) {
      assertVisible(mod.name, expToken, expToken, visible, importedNames);
    }

    const consumers = [...(mod.providers ?? []), ...(mod.controllers ?? [])];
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
}

/**
 * Runs boot-time topological sort, structural cycle detection, missing-token
 * validation, and transitive request-scope bubbling (preserving transient semantics).
 */
export function analyzeDependencyGraph(
  records: ReadonlyMap<Token, ProviderRecord>,
  strictScopes: 'bubble' | 'error' = 'bubble',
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

  // Fixed-point bubbling separating `effectiveScope` from `usesRequestScope` so
  // `transient -> request` stays transient while `singleton -> transient -> request` bubbles.
  const effectiveScopes = new Map<Token, Scope>();
  const usesRequestScope = new Map<Token, boolean>();
  for (const [token, record] of records) {
    effectiveScopes.set(token, record.declaredScope);
    usesRequestScope.set(token, record.declaredScope === 'request');
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const token of topoOrder) {
      const record = records.get(token)!;
      if (usesRequestScope.get(token)) continue;

      const deps = depsByToken.get(token) ?? [];
      for (const dep of deps) {
        const targetToken = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
        if (targetToken === CONTAINER) continue;
        if (!records.has(targetToken)) continue;

        if (usesRequestScope.get(targetToken)) {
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
          changed = true;
          break;
        }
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
  };
}
