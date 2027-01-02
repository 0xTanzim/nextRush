import { CLASS_CONTAINER_KEY, INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type { AXFragment } from '@nextrush/types';
import {
  compileContainerGraph,
  getProviderDependencies,
  validateProvider,
  type ProviderRecord,
} from './compiler.js';
import { createDelayedProxy, getCurrentScopeSlots, runWithScopeSlots } from './delayed-proxy.js';
import {
  CircularDependencyError,
  DependencyResolutionError,
  InvalidProviderError,
  formatToken,
} from './errors.js';
import {
  getServiceScope,
  isDelayedToken,
  isServiceLazy,
  unwrapDelayedToken,
} from './metadata.js';
import { assertValidToken, getDefaultTokenProvider, unwrapToken } from './token.js';
import {
  CONTAINER,
  type CompileOptions,
  type CompiledContainer,
  type Constructor,
  type Container,
  type Provider,
  type RegisterOptions,
  type Scope,
  type Token,
  type TokenInput,
} from './types.js';

class NextRushContainer implements Container {
  private readonly records = new Map<Token, ProviderRecord>();
  private readonly multiRecords = new Map<Token, ProviderRecord[]>();
  private readonly singletons = new Map<Token, unknown>();
  private readonly bootstrappedValues = new Map<Token, unknown>();
  private readonly parent: NextRushContainer | undefined;
  private readonly resolvingRecords: ProviderRecord[] = [];
  private resetEpoch = 0;
  private instanceEpoch = 0;

  constructor(parent?: NextRushContainer) {
    this.parent = parent;
  }

  register<T>(tokenInput: TokenInput<T>, provider: Provider<T>, options?: RegisterOptions): this {
    const token = unwrapToken(tokenInput);
    assertValidToken(token);
    validateProvider(token, provider);

    let declaredScope: Scope = options?.scope ?? 'singleton';
    if (options?.scope === undefined && 'useClass' in provider) {
      declaredScope = getServiceScope(provider.useClass) ?? 'singleton';
    }
    const lazy =
      options?.lazy ?? ('useClass' in provider ? isServiceLazy(provider.useClass) : false);

    const record: ProviderRecord = {
      token,
      provider,
      declaredScope,
      ...(lazy ? { lazy: true } : {}),
    };

    this.records.set(token, record);
    if (options?.multi === false) {
      this.multiRecords.set(token, [record]);
    } else {
      let list = this.multiRecords.get(token);
      if (!list) {
        list = [];
        this.multiRecords.set(token, list);
      }
      list.push(record);
    }

    // Invalidate any stale cached singleton when re-registering (e.g. test mocks).
    this.singletons.delete(token);
    this.bootstrappedValues.delete(token);

    return this;
  }

  isRegistered(tokenInput: TokenInput): boolean {
    const token = unwrapToken(tokenInput);
    if (this.records.has(token)) return true;
    if (this.parent?.isRegistered(token)) return true;
    return getDefaultTokenProvider(token) !== undefined;
  }

  resolve<T>(tokenInput: TokenInput<T>): T {
    const token = unwrapToken(tokenInput);
    return this.resolveInternal(token, []) as T;
  }

  async resolveAsync<T>(tokenInput: TokenInput<T>): Promise<T> {
    return await this.resolve(tokenInput);
  }

  resolveAll<T>(tokenInput: TokenInput<T>): T[] {
    const token = unwrapToken(tokenInput);
    const collected = this.collectMultiRecords(token);
    if (collected.length === 0) {
      throw new DependencyResolutionError(token);
    }
    return collected.map((rec) => {
      const active = this.resolvingRecords.indexOf(rec);
      if (active !== -1) {
        throw this.circularDependencyError(rec, active);
      }
      this.resolvingRecords.push(rec);
      try {
        return this.instantiateRecord(rec, []);
      } finally {
        this.resolvingRecords.pop();
      }
    }) as T[];
  }

  clearInstances(): void {
    this.instanceEpoch += 1;
    this.singletons.clear();
    this.bootstrappedValues.clear();
  }

  reset(): void {
    this.resetEpoch += 1;
    this.instanceEpoch += 1;
    this.records.clear();
    this.multiRecords.clear();
    this.singletons.clear();
    this.bootstrappedValues.clear();
  }

  createChild(): Container {
    return new NextRushContainer(this);
  }

  async bootstrap(): Promise<void> {
    const merged = this.collectAllRecords();
    const expansionQueue: Token[] = Array.from(merged.keys());
    for (const curTok of expansionQueue) {
      const rec = merged.get(curTok);
      if (!rec) continue;
      for (const dep of getProviderDependencies(rec)) {
        const depTok = isDelayedToken(dep.token) ? unwrapDelayedToken(dep.token) : dep.token;
        if (depTok === CONTAINER || merged.has(depTok)) continue;
        const defaultRec = getDefaultTokenProvider(depTok);
        if (defaultRec !== undefined) {
          merged.set(depTok, defaultRec);
          expansionQueue.push(depTok);
        }
      }
    }
    const state = new Map<Token, 0 | 1 | 2>();
    const chain: Token[] = [];
    const ordered: Token[] = [];

    const visit = (token: Token): void => {
      const s = state.get(token) ?? 0;
      if (s === 2) return;
      if (s === 1) {
        const start = chain.indexOf(token);
        throw new CircularDependencyError([...chain.slice(start), token].map(formatToken));
      }
      const rec = merged.get(token);
      if (!rec) return;

      state.set(token, 1);
      chain.push(token);
      for (const dep of getProviderDependencies(rec)) {
        if (isDelayedToken(dep.token)) continue;
        if (merged.has(dep.token)) {
          visit(dep.token);
        }
      }
      chain.pop();
      state.set(token, 2);
      ordered.push(token);
    };

    for (const token of merged.keys()) {
      visit(token);
    }

    for (const token of ordered) {
      const record = merged.get(token)!;
      if ('useFactory' in record.provider && record.declaredScope === 'singleton' && record.lazy !== true) {
        if (this.bootstrappedValues.has(token)) continue;
        const deps = getProviderDependencies(record);
        const args = deps.map((dep) => this.resolveDepForDynamic(dep.token, Boolean(dep.optional), [token]));
        let pending: Promise<unknown>;
        this.resolvingRecords.push(record);
        try {
          pending = Promise.resolve(Reflect.apply(record.provider.useFactory, undefined, args));
        } finally {
          this.resolvingRecords.pop();
        }
        const result = await pending;
        this.bootstrappedValues.set(token, result);
        this.singletons.set(token, result);
      }
    }
  }

  compile(options?: CompileOptions): CompiledContainer {
    const mergedRecords = this.collectAllRecords();
    const mergedPreResolved = this.collectPreResolvedSingletons();
    const compiled = compileContainerGraph(mergedRecords, mergedPreResolved, this, options, (token, inst) => {
      if (this.records.has(token) && !this.singletons.has(token)) {
        this.singletons.set(token, inst);
      }
    });
    Object.defineProperty(this, CLASS_CONTAINER_KEY, {
      value: compiled,
      enumerable: false,
      configurable: true,
    });
    return compiled;
  }

  [INSPECT_PROVIDER](): AXFragment {
    const records = this.collectAllRecords();
    const providers = Array.from(records.values()).map((rec) => {
      const deps = getProviderDependencies(rec).map((d) => formatToken(d.token));
      return {
        token: formatToken(rec.token),
        declaredScope: rec.declaredScope,
        effectiveScope: rec.declaredScope,
        bubbled: false,
        dependencies: deps,
        hasInit: false,
        hasShutdown: false,
        hasRequestEnd: false,
      };
    });
    return {
      providerId: 'nextrush.di',
      pkg: '@nextrush/di',
      version: '5.0.0',
      state: 'declared',
      data: {
        compiled: false,
        requestSlotCount: 0,
        hasLifecycleHooks: false,
        hasRequestDisposers: false,
        providers,
      },
    };
  }

  private lookupRecord(token: Token): ProviderRecord | undefined {
    const local = this.records.get(token);
    if (local) return local;
    const inherited = this.parent?.lookupRecord(token);
    if (inherited) return inherited;
    return getDefaultTokenProvider(token);
  }

  private collectMultiRecords(token: Token): ProviderRecord[] {
    const parentList = this.parent ? this.parent.collectMultiRecords(token) : [];
    const localList = this.multiRecords.get(token) ?? [];
    return [...parentList, ...localList];
  }

  private collectAllRecords(): Map<Token, ProviderRecord> {
    const out = this.parent ? this.parent.collectAllRecords() : new Map<Token, ProviderRecord>();
    for (const [token, record] of this.records) {
      out.set(token, record);
    }
    return out;
  }

  private collectPreResolvedSingletons(): Map<Token, unknown> {
    const out = this.parent
      ? this.parent.collectPreResolvedSingletons()
      : new Map<Token, unknown>();
    for (const [token, val] of this.singletons) {
      out.set(token, val);
    }
    for (const [token, val] of this.bootstrappedValues) {
      out.set(token, val);
    }
    return out;
  }

  private resolveInternal(token: Token, chain: Token[]): unknown {
    if (token === CONTAINER) {
      return this;
    }
    const record = this.lookupRecord(token);
    if (!record) {
      throw new DependencyResolutionError(token, chain.map(formatToken));
    }
    if (record.declaredScope === 'singleton') {
      const bootstrapped = this.bootstrappedValues.get(token);
      if (bootstrapped !== undefined || this.bootstrappedValues.has(token)) {
        return bootstrapped;
      }
      const singleton = this.singletons.get(token);
      if (singleton !== undefined || this.singletons.has(token)) {
        return singleton;
      }
      if (!this.records.has(token) && this.parent) {
        let cur: NextRushContainer | undefined = this.parent;
        let inAncestor = false;
        while (cur !== undefined) {
          if (cur.records.has(token)) {
            inAncestor = true;
            break;
          }
          cur = cur.parent;
        }
        if (inAncestor) {
          return this.parent.resolveInternal(token, chain);
        }
      }
    }
    const start = chain.indexOf(token);
    if (start !== -1) {
      throw new CircularDependencyError([...chain.slice(start), token].map(formatToken));
    }
    const active = this.resolvingRecords.indexOf(record);
    if (active !== -1) {
      throw this.circularDependencyError(record, active);
    }

    if (record.declaredScope === 'singleton') {
      this.resolvingRecords.push(record);
      chain.push(token);
      try {
        const created = runWithScopeSlots(undefined, () => this.instantiateRecord(record, chain));
        this.singletons.set(token, created);
        return created;
      } finally {
        chain.pop();
        this.resolvingRecords.pop();
      }
    }

    this.resolvingRecords.push(record);
    chain.push(token);
    try {
      return this.instantiateRecord(record, chain);
    } finally {
      chain.pop();
      this.resolvingRecords.pop();
    }
  }

  private circularDependencyError(record: ProviderRecord, start: number): CircularDependencyError {
    return new CircularDependencyError(
      [...this.resolvingRecords.slice(start), record].map((entry) => formatToken(entry.token)),
    );
  }

  private resolveDepForDynamic(
    rawDepToken: Token | { readonly __nextrushDelay: true; readonly forwardRef: () => Constructor },
    optional: boolean,
    chain: Token[],
  ): unknown {
    const delayed = isDelayedToken(rawDepToken);
    const targetToken = delayed ? unwrapDelayedToken(rawDepToken) : rawDepToken;
    if (targetToken === CONTAINER) {
      return this;
    }

    if (!this.isRegistered(targetToken)) {
      if (optional) return undefined;
      throw new DependencyResolutionError(targetToken, chain.map(formatToken));
    }

    if (delayed) {
      let cached: object | undefined;
      let cachedEpoch = this.instanceEpoch;
      const capturedSelfResetEpoch = this.resetEpoch;
      const capturedAncestors: {
        container: NextRushContainer;
        resetEpoch: number;
        instanceEpoch: number;
      }[] = [];
      for (let cur = this.parent; cur !== undefined; cur = cur.parent) {
        capturedAncestors.push({
          container: cur,
          resetEpoch: cur.resetEpoch,
          instanceEpoch: cur.instanceEpoch,
        });
      }
      const isDisposed = (): boolean => {
        if (this.resetEpoch !== capturedSelfResetEpoch) return true;
        for (const entry of capturedAncestors) {
          if (entry.container.resetEpoch !== entry.resetEpoch) return true;
        }
        return false;
      };
      const isCacheValid = (): boolean => {
        if (cached === undefined || cachedEpoch !== this.instanceEpoch) return false;
        for (const entry of capturedAncestors) {
          if (entry.container.instanceEpoch !== entry.instanceEpoch) return false;
        }
        return true;
      };
      return createDelayedProxy(
        () => {
          if (isCacheValid()) {
            return cached!;
          }
          const resolved = this.resolve(targetToken);
          if (resolved === undefined || resolved === null || typeof resolved !== 'object') {
            throw new InvalidProviderError(
              targetToken,
              'delay() target must resolve to an object instance',
            );
          }
          cached = resolved;
          cachedEpoch = this.instanceEpoch;
          for (const entry of capturedAncestors) {
            entry.instanceEpoch = entry.container.instanceEpoch;
          }
          return resolved;
        },
        getCurrentScopeSlots(),
        isDisposed,
      );
    }

    return this.resolveInternal(targetToken, chain);
  }

  private instantiateRecord(record: ProviderRecord, chain: Token[]): unknown {
    const { provider } = record;
    if ('useValue' in provider) {
      return provider.useValue;
    }
    if ('useFactory' in provider) {
      const deps = getProviderDependencies(record);
      if (deps.length === 0) {
        return provider.useFactory();
      }
      const args = deps.map((dep) =>
        this.resolveDepForDynamic(dep.token, Boolean(dep.optional), chain),
      );
      return Reflect.apply(provider.useFactory, undefined, args);
    }

    const Ctor = provider.useClass as unknown as new (...args: unknown[]) => unknown;
    const deps = getProviderDependencies(record);
    if (deps.length === 0) {
      return new Ctor();
    }

    const args = deps.map((dep) =>
      this.resolveDepForDynamic(dep.token, Boolean(dep.optional), chain),
    );
    return new Ctor(...args);
  }
}

export function createContainer(): Container {
  return new NextRushContainer();
}

export function registerClass<T>(
  target: Container,
  ctor: Constructor<T>,
  options?: RegisterOptions,
): Container {
  return target.register(ctor, { useClass: ctor }, options);
}
