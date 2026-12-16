import { CircularDependencyError, DIError, InvalidProviderError, formatToken } from './errors.js';
import type { ProviderRecord } from './graph-analyzer.js';
import {
  DISPOSED_SLOT_ARRAYS,
  getPrototypeDisposerKind,
  hasPrototypeOnRequestEnd,
  trackDynamicTransientDisposable,
  trackTransientDisposable,
} from './lifecycle.js';
import { isDelayedToken, unwrapDelayedToken } from './metadata.js';
import {
  CONTAINER,
  type CompileOptions,
  type CompiledContainer,
  type Constructor,
  type Container,
  type InjectionDescriptor,
  type Provider,
  type RegisterOptions,
  type Scope,
  type Token,
} from './types.js';

export type RawResolverFn = (
  slotsOrReg0?: unknown,
  ctxValue?: unknown,
  reg1?: unknown,
) => unknown;

export const CTX_RESOLVER: RawResolverFn = (_slots, ctxValue) => ctxValue;
export const REG0_RESOLVER: RawResolverFn = (reg0) => reg0;
export const REG1_RESOLVER: RawResolverFn = (_reg0, _ctx, reg1) => reg1;

export type ArgBinding =
  | { readonly kind: 'const'; readonly value: unknown }
  | { readonly kind: 'ctx' }
  | { readonly kind: 'reg0' }
  | { readonly kind: 'reg1' }
  | { readonly kind: 'container' }
  | { readonly kind: 'fn'; readonly fn: RawResolverFn };

const EMPTY_DISPOSED_SLOTS: unknown[] = [];
const ACTIVE_SCOPED_VIEWS = new WeakMap<unknown[], ScopedContainerView>();

export class ResolutionChains {
  private readonly _fallback: Token[] = [];
  private readonly _scopedFallbacks: Token[][] = [];
  private readonly _bySlots = new WeakMap<unknown[], Token[]>();
  private readonly _standaloneSlots = new WeakSet<unknown[]>();

  markStandalone(slots: unknown[]): void {
    this._standaloneSlots.add(slots);
  }

  runInScope<T>(fn: () => T): T {
    this._scopedFallbacks.push([]);
    try {
      return fn();
    } finally {
      this._scopedFallbacks.pop();
    }
  }

  chainFor(slots: unknown): Token[] {
    if (!Array.isArray(slots) || this._standaloneSlots.has(slots)) {
      return this._scopedFallbacks[this._scopedFallbacks.length - 1] ?? this._fallback;
    }
    let chain = this._bySlots.get(slots);
    if (!chain) {
      chain = [];
      this._bySlots.set(slots, chain);
    }
    return chain;
  }
}
type BoundMethodFn = (...args: unknown[]) => unknown;
const DELAYED_BOUND_FN_CACHE = new WeakMap<object, Map<PropertyKey, BoundMethodFn>>();

export function invalidateScopedView(slots: unknown[]): void {
  const view = ACTIVE_SCOPED_VIEWS.get(slots);
  if (view) {
    view.dispose();
    ACTIVE_SCOPED_VIEWS.delete(slots);
  }
}

export class ScopedContainerView implements Container {
  private readonly _base: Container;
  private readonly _compiledSingletons: ReadonlyMap<Token, unknown>;
  private readonly _rawResolvers: ReadonlyMap<Token, RawResolverFn>;
  private _slots: unknown[];
  private _disposed = false;
  private readonly _chains: ResolutionChains;

  constructor(
    base: Container,
    compiledSingletons: ReadonlyMap<Token, unknown>,
    rawResolvers: ReadonlyMap<Token, RawResolverFn>,
    slots: unknown[],
    chains: ResolutionChains = new ResolutionChains(),
  ) {
    this._base = base;
    this._compiledSingletons = compiledSingletons;
    this._rawResolvers = rawResolvers;
    this._slots = slots;
    this._chains = chains;
  }

  private assertActive(): void {
    if (this._disposed || DISPOSED_SLOT_ARRAYS.has(this._slots)) {
      this._disposed = true;
      this._slots = EMPTY_DISPOSED_SLOTS;
      throw new DIError('Request scope has already been disposed', 'DI_SCOPE_DISPOSED');
    }
  }

  dispose(): void {
    this._disposed = true;
    this._slots = EMPTY_DISPOSED_SLOTS;
  }

  register<T>(token: Token<T>, provider: Provider<T>, options?: RegisterOptions): this {
    this._base.register(token, provider, options);
    return this;
  }

  isRegistered(token: Token): boolean {
    if (token === CONTAINER) return true;
    return (
      this._compiledSingletons.has(token) ||
      this._rawResolvers.has(token) ||
      this._base.isRegistered(token)
    );
  }

  resolve<T>(token: Token<T>): T {
    this.assertActive();
    if (token === CONTAINER) return this as unknown as T;
    const chain = this._chains.chainFor(this._slots);
    if (chain.includes(token)) {
      const start = chain.indexOf(token);
      throw new CircularDependencyError([...chain.slice(start), token].map(formatToken));
    }
    if (this._compiledSingletons.has(token)) {
      return this._compiledSingletons.get(token) as T;
    }
    const compiledFn = this._rawResolvers.get(token);
    if (compiledFn) {
      return compiledFn(this._slots) as T;
    }
    return this._base.resolve(token);
  }

  async resolveAsync<T>(token: Token<T>): Promise<T> {
    return await this.resolve(token);
  }

  resolveAll<T>(token: Token<T>): T[] {
    this.assertActive();
    return this._base.resolveAll(token);
  }

  clearInstances(): void {
    this._base.clearInstances();
  }

  reset(): void {
    this._base.reset();
  }

  createChild(): Container {
    return this._base.createChild();
  }

  bootstrap(): Promise<void> {
    return this._base.bootstrap();
  }

  compile(options?: CompileOptions): CompiledContainer {
    return this._base.compile(options);
  }
}

function getOrCreateScopedView(
  base: Container,
  compiledSingletons: ReadonlyMap<Token, unknown>,
  rawResolvers: ReadonlyMap<Token, RawResolverFn>,
  slots: unknown[],
  chains: ResolutionChains,
): ScopedContainerView {
  let view = ACTIVE_SCOPED_VIEWS.get(slots);
  if (!view) {
    view = new ScopedContainerView(base, compiledSingletons, rawResolvers, slots, chains);
    ACTIVE_SCOPED_VIEWS.set(slots, view);
  }
  return view;
}

function createDelayedProxy(
  resolveTarget: () => object,
  slotsToCheck?: unknown[],
): object {
  const getTarget = (): object => {
    if (slotsToCheck !== undefined && DISPOSED_SLOT_ARRAYS.has(slotsToCheck)) {
      throw new DIError('Request scope has already been disposed', 'DI_SCOPE_DISPOSED');
    }
    return resolveTarget();
  };

  return new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      const instance = getTarget();
      const value: unknown = Reflect.get(instance, prop, instance);
      if (typeof value !== 'function') return value;
      let cache = DELAYED_BOUND_FN_CACHE.get(instance);
      let bound = cache?.get(prop);
      if (!bound) {
        bound = (value as BoundMethodFn).bind(instance);
        if (!cache) {
          cache = new Map();
          DELAYED_BOUND_FN_CACHE.set(instance, cache);
        }
        cache.set(prop, bound);
      }
      return bound;
    },
    set(_target, prop, value) {
      const instance = getTarget();
      return Reflect.set(instance, prop, value, instance);
    },
    has(_target, prop) {
      return Reflect.has(getTarget(), prop);
    },
    ownKeys() {
      return Reflect.ownKeys(getTarget());
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(getTarget(), prop);
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(getTarget());
    },
  });
}

function bindingToFn(b: ArgBinding): RawResolverFn | undefined {
  if (b.kind === 'const') return undefined;
  if (b.kind === 'ctx') return CTX_RESOLVER;
  if (b.kind === 'reg0') return REG0_RESOLVER;
  if (b.kind === 'reg1') return REG1_RESOLVER;
  if (b.kind === 'fn') return b.fn;
  return undefined;
}

function bindingToConst(b: ArgBinding): unknown {
  return b.kind === 'const' ? b.value : undefined;
}

export function buildArgBindings(
  deps: readonly InjectionDescriptor[],
  records: ReadonlyMap<Token, ProviderRecord>,
  effectiveScopes: ReadonlyMap<Token, Scope>,
  singletons: ReadonlyMap<Token, unknown>,
  resolverMap: ReadonlyMap<Token, RawResolverFn>,
  contextToken?: Token,
  ssaReg0Token?: Token,
  ssaReg1Token?: Token,
  resolvingSingletonChain?: readonly Token[],
  containerResolver?: RawResolverFn,
): ArgBinding[] {
  return deps.map((dep): ArgBinding => {
    const delayed = isDelayedToken(dep.token);
    const targetToken = delayed ? unwrapDelayedToken(dep.token) : dep.token;

    if (targetToken === CONTAINER) {
      return containerResolver ? { kind: 'fn', fn: containerResolver } : { kind: 'container' };
    }
    if (!records.has(targetToken)) {
      return { kind: 'const', value: undefined };
    }
    if (!delayed && contextToken !== undefined && targetToken === contextToken) {
      return { kind: 'ctx' };
    }
    if (!delayed && ssaReg0Token !== undefined && targetToken === ssaReg0Token) {
      return { kind: 'reg0' };
    }
    if (!delayed && ssaReg1Token !== undefined && targetToken === ssaReg1Token) {
      return { kind: 'reg1' };
    }

    const targetScope = effectiveScopes.get(targetToken)!;

    if (delayed) {
      if (targetScope === 'singleton') {
        return {
          kind: 'fn',
          fn: () => {
            if (singletons.has(targetToken)) {
              return singletons.get(targetToken);
            }
            return createDelayedProxy(() => {
              if (!singletons.has(targetToken)) {
                if (resolvingSingletonChain && resolvingSingletonChain.length > 0) {
                  const chain = resolvingSingletonChain.map(formatToken);
                  chain.push(formatToken(targetToken));
                  throw new CircularDependencyError(chain);
                }
                throw new CircularDependencyError([formatToken(targetToken)]);
              }
              const resolved = singletons.get(targetToken);
              if (resolved === undefined || resolved === null || typeof resolved !== 'object') {
                throw new InvalidProviderError(
                  targetToken,
                  'delay() target must resolve to an object instance',
                );
              }
              return resolved;
            });
          },
        };
      }
      return {
        kind: 'fn',
        fn: (slots, ctxValue, reg1) =>
          createDelayedProxy(
            () => {
              const resolver = resolverMap.get(targetToken);
              const resolved = resolver ? resolver(slots, ctxValue, reg1) : undefined;
              if (resolved === undefined || resolved === null || typeof resolved !== 'object') {
                throw new InvalidProviderError(
                  targetToken,
                  'delay() target must resolve to an object instance',
                );
              }
              return resolved;
            },
            Array.isArray(slots) ? slots : undefined,
          ),
      };
    }

    if (targetScope === 'singleton') {
      return { kind: 'const', value: singletons.get(targetToken) };
    }

    return { kind: 'fn', fn: resolverMap.get(targetToken)! };
  });
}

export function buildClassThunk(
  Ctor: Constructor,
  bindings: readonly ArgBinding[],
  useReg1 = false,
): RawResolverFn {
  const RawCtor = Ctor as unknown as new (...args: unknown[]) => unknown;
  const count = bindings.length;

  if (count === 0) {
    return () => new RawCtor();
  }

  if (count === 1) {
    const b0 = bindings[0]!;
    if (b0.kind === 'const') {
      const v0 = b0.value;
      return () => new RawCtor(v0);
    }
    if (b0.kind === 'ctx') return (_s, ctxValue) => new RawCtor(ctxValue);
    if (b0.kind === 'reg0') return (reg0) => new RawCtor(reg0);
    if (b0.kind === 'reg1') return (_r0, _ctx, reg1) => new RawCtor(reg1);
    const f0 = b0.kind === 'fn' ? b0.fn : undefined;
    if (!f0) return () => new RawCtor(undefined);
    return useReg1
      ? (s, ctx, r1) => new RawCtor(f0(s, ctx, r1))
      : (s, ctx) => new RawCtor(f0(s, ctx));
  }

  if (count === 2) {
    const b0 = bindings[0]!;
    const b1 = bindings[1]!;
    if (b0.kind === 'const' && b1.kind === 'const') {
      const v0 = b0.value;
      const v1 = b1.value;
      return () => new RawCtor(v0, v1);
    }
    if (b0.kind === 'const' && b1.kind === 'fn') {
      const v0 = b0.value;
      const f1 = b1.fn;
      return useReg1
        ? (s, ctx, r1) => new RawCtor(v0, f1(s, ctx, r1))
        : (s, ctx) => new RawCtor(v0, f1(s, ctx));
    }
    if (b0.kind === 'fn' && b1.kind === 'const') {
      const f0 = b0.fn;
      const v1 = b1.value;
      return useReg1
        ? (s, ctx, r1) => new RawCtor(f0(s, ctx, r1), v1)
        : (s, ctx) => new RawCtor(f0(s, ctx), v1);
    }
    if (b0.kind === 'fn' && b1.kind === 'fn') {
      const f0 = b0.fn;
      const f1 = b1.fn;
      return useReg1
        ? (s, ctx, r1) => new RawCtor(f0(s, ctx, r1), f1(s, ctx, r1))
        : (s, ctx) => new RawCtor(f0(s, ctx), f1(s, ctx));
    }
    if (b0.kind === 'reg0' && b1.kind === 'reg1') {
      return (reg0, _ctx, reg1) => new RawCtor(reg0, reg1);
    }
    if (b0.kind === 'reg1' && b1.kind === 'reg0') {
      return (reg0, _ctx, reg1) => new RawCtor(reg1, reg0);
    }
    if (b0.kind === 'const' && b1.kind === 'ctx') {
      const v0 = b0.value;
      return (_s, ctx) => new RawCtor(v0, ctx);
    }
    if (b0.kind === 'ctx' && b1.kind === 'const') {
      const v1 = b1.value;
      return (_s, ctx) => new RawCtor(ctx, v1);
    }
    if (b0.kind === 'const' && b1.kind === 'reg0') {
      const v0 = b0.value;
      return (reg0) => new RawCtor(v0, reg0);
    }
    if (b0.kind === 'reg0' && b1.kind === 'const') {
      const v1 = b1.value;
      return (reg0) => new RawCtor(reg0, v1);
    }
    const f0 = bindingToFn(b0);
    const v0 = bindingToConst(b0);
    const f1 = bindingToFn(b1);
    const v1 = bindingToConst(b1);
    return useReg1
      ? (s, ctx, r1) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx, r1) : v0,
            f1 !== undefined ? f1(s, ctx, r1) : v1,
          )
      : (s, ctx) =>
          new RawCtor(f0 !== undefined ? f0(s, ctx) : v0, f1 !== undefined ? f1(s, ctx) : v1);
  }

  if (count === 3) {
    const f0 = bindingToFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    const f1 = bindingToFn(bindings[1]!);
    const v1 = bindingToConst(bindings[1]!);
    const f2 = bindingToFn(bindings[2]!);
    const v2 = bindingToConst(bindings[2]!);
    const mask = (f0 !== undefined ? 1 : 0) | (f1 !== undefined ? 2 : 0) | (f2 !== undefined ? 4 : 0);
    if (mask === 0) return () => new RawCtor(v0, v1, v2);
    if (!useReg1) {
      if (mask === 1) return (s, ctx) => new RawCtor(f0!(s, ctx), v1, v2);
      if (mask === 2) return (s, ctx) => new RawCtor(v0, f1!(s, ctx), v2);
      if (mask === 4) return (s, ctx) => new RawCtor(v0, v1, f2!(s, ctx));
      if (mask === 7) return (s, ctx) => new RawCtor(f0!(s, ctx), f1!(s, ctx), f2!(s, ctx));
      return (s, ctx) =>
        new RawCtor(
          f0 !== undefined ? f0(s, ctx) : v0,
          f1 !== undefined ? f1(s, ctx) : v1,
          f2 !== undefined ? f2(s, ctx) : v2,
        );
    }
    return (s, ctx, r1) =>
      new RawCtor(
        f0 !== undefined ? f0(s, ctx, r1) : v0,
        f1 !== undefined ? f1(s, ctx, r1) : v1,
        f2 !== undefined ? f2(s, ctx, r1) : v2,
      );
  }

  if (count === 4) {
    const f0 = bindingToFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    const f1 = bindingToFn(bindings[1]!);
    const v1 = bindingToConst(bindings[1]!);
    const f2 = bindingToFn(bindings[2]!);
    const v2 = bindingToConst(bindings[2]!);
    const f3 = bindingToFn(bindings[3]!);
    const v3 = bindingToConst(bindings[3]!);
    const mask =
      (f0 !== undefined ? 1 : 0) |
      (f1 !== undefined ? 2 : 0) |
      (f2 !== undefined ? 4 : 0) |
      (f3 !== undefined ? 8 : 0);
    if (mask === 0) return () => new RawCtor(v0, v1, v2, v3);
    if (!useReg1) {
      if (mask === 1) return (s, ctx) => new RawCtor(f0!(s, ctx), v1, v2, v3);
      if (mask === 2) return (s, ctx) => new RawCtor(v0, f1!(s, ctx), v2, v3);
      if (mask === 4) return (s, ctx) => new RawCtor(v0, v1, f2!(s, ctx), v3);
      if (mask === 8) return (s, ctx) => new RawCtor(v0, v1, v2, f3!(s, ctx));
      if (mask === 15) {
        return (s, ctx) => new RawCtor(f0!(s, ctx), f1!(s, ctx), f2!(s, ctx), f3!(s, ctx));
      }
      return (s, ctx) =>
        new RawCtor(
          f0 !== undefined ? f0(s, ctx) : v0,
          f1 !== undefined ? f1(s, ctx) : v1,
          f2 !== undefined ? f2(s, ctx) : v2,
          f3 !== undefined ? f3(s, ctx) : v3,
        );
    }
    return (s, ctx, r1) =>
      new RawCtor(
        f0 !== undefined ? f0(s, ctx, r1) : v0,
        f1 !== undefined ? f1(s, ctx, r1) : v1,
        f2 !== undefined ? f2(s, ctx, r1) : v2,
        f3 !== undefined ? f3(s, ctx, r1) : v3,
      );
  }

  if (count === 5) {
    const f0 = bindingToFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    const f1 = bindingToFn(bindings[1]!);
    const v1 = bindingToConst(bindings[1]!);
    const f2 = bindingToFn(bindings[2]!);
    const v2 = bindingToConst(bindings[2]!);
    const f3 = bindingToFn(bindings[3]!);
    const v3 = bindingToConst(bindings[3]!);
    const f4 = bindingToFn(bindings[4]!);
    const v4 = bindingToConst(bindings[4]!);
    return useReg1
      ? (s, ctx, r1) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx, r1) : v0,
            f1 !== undefined ? f1(s, ctx, r1) : v1,
            f2 !== undefined ? f2(s, ctx, r1) : v2,
            f3 !== undefined ? f3(s, ctx, r1) : v3,
            f4 !== undefined ? f4(s, ctx, r1) : v4,
          )
      : (s, ctx) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx) : v0,
            f1 !== undefined ? f1(s, ctx) : v1,
            f2 !== undefined ? f2(s, ctx) : v2,
            f3 !== undefined ? f3(s, ctx) : v3,
            f4 !== undefined ? f4(s, ctx) : v4,
          );
  }

  if (count === 6) {
    const f0 = bindingToFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    const f1 = bindingToFn(bindings[1]!);
    const v1 = bindingToConst(bindings[1]!);
    const f2 = bindingToFn(bindings[2]!);
    const v2 = bindingToConst(bindings[2]!);
    const f3 = bindingToFn(bindings[3]!);
    const v3 = bindingToConst(bindings[3]!);
    const f4 = bindingToFn(bindings[4]!);
    const v4 = bindingToConst(bindings[4]!);
    const f5 = bindingToFn(bindings[5]!);
    const v5 = bindingToConst(bindings[5]!);
    return useReg1
      ? (s, ctx, r1) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx, r1) : v0,
            f1 !== undefined ? f1(s, ctx, r1) : v1,
            f2 !== undefined ? f2(s, ctx, r1) : v2,
            f3 !== undefined ? f3(s, ctx, r1) : v3,
            f4 !== undefined ? f4(s, ctx, r1) : v4,
            f5 !== undefined ? f5(s, ctx, r1) : v5,
          )
      : (s, ctx) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx) : v0,
            f1 !== undefined ? f1(s, ctx) : v1,
            f2 !== undefined ? f2(s, ctx) : v2,
            f3 !== undefined ? f3(s, ctx) : v3,
            f4 !== undefined ? f4(s, ctx) : v4,
            f5 !== undefined ? f5(s, ctx) : v5,
          );
  }

  // Structure-of-Arrays (SoA) flat parallel arrays for 7+ deps (contiguous L1 cache scan).
  const fns = bindings.map(bindingToFn);
  const vals = bindings.map(bindingToConst);
  return useReg1
    ? (s, ctx, r1) => {
        const args = new Array<unknown>(count);
        for (let i = 0; i < count; i++) {
          const fn = fns[i];
          args[i] = fn !== undefined ? fn(s, ctx, r1) : vals[i];
        }
        return Reflect.construct(RawCtor, args);
      }
    : (s, ctx) => {
        const args = new Array<unknown>(count);
        for (let i = 0; i < count; i++) {
          const fn = fns[i];
          args[i] = fn !== undefined ? fn(s, ctx) : vals[i];
        }
        return Reflect.construct(RawCtor, args);
      };
}

function resolveContainerArg(
  slots: unknown,
  baseContainer: Container,
  compiledSingletons: ReadonlyMap<Token, unknown>,
  rawResolvers: ReadonlyMap<Token, RawResolverFn>,
  usesRequest: boolean,
  chains: ResolutionChains,
): Container {
  if (usesRequest && Array.isArray(slots)) {
    return getOrCreateScopedView(
      baseContainer,
      compiledSingletons,
      rawResolvers,
      slots,
      chains,
    );
  }
  const standaloneSlots: unknown[] = [];
  chains.markStandalone(standaloneSlots);
  return new ScopedContainerView(
    baseContainer,
    compiledSingletons,
    rawResolvers,
    standaloneSlots,
    chains,
  );
}

export function wrapResolutionChain(
  token: Token,
  rawFactory: RawResolverFn,
  chains: ResolutionChains,
): RawResolverFn {
  return (slots, ctxValue, reg1) => {
    const chain = chains.chainFor(slots);
    const activeIndex = chain.indexOf(token);
    if (activeIndex !== -1) {
      throw new CircularDependencyError(
        [...chain.slice(activeIndex), token].map(formatToken),
      );
    }
    chain.push(token);
    try {
      return rawFactory(slots, ctxValue, reg1);
    } finally {
      chain.pop();
    }
  };
}

export function makeContainerArgResolver(
  baseContainer: Container,
  compiledSingletons: ReadonlyMap<Token, unknown>,
  rawResolvers: ReadonlyMap<Token, RawResolverFn>,
  usesRequest: boolean,
  chains: ResolutionChains = new ResolutionChains(),
): RawResolverFn {
  return (s) =>
    resolveContainerArg(
      s,
      baseContainer,
      compiledSingletons,
      rawResolvers,
      usesRequest,
      chains,
    );
}

function rejectAsyncNonSingletonResult(token: Token, value: unknown): unknown {
  if (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  ) {
    throw new InvalidProviderError(
      token,
      'async useFactory (returning a Promise) is only supported for singleton scope',
    );
  }
  return value;
}

export function buildFactoryThunk(
  token: Token,
  factory: (...deps: unknown[]) => unknown,
  bindings: readonly ArgBinding[],
  baseContainer: Container,
  compiledSingletons: ReadonlyMap<Token, unknown>,
  rawResolvers: ReadonlyMap<Token, RawResolverFn>,
  usesRequest: boolean,
  enforceSyncResult: boolean,
  chains: ResolutionChains = new ResolutionChains(),
): RawResolverFn {
  const resolveBindingFn = (b: ArgBinding): RawResolverFn | undefined => {
    if (b.kind === 'container') {
      return (s) =>
        resolveContainerArg(
          s,
          baseContainer,
          compiledSingletons,
          rawResolvers,
          usesRequest,
          chains,
        );
    }
    return bindingToFn(b);
  };

  const count = bindings.length;
  if (count === 0) {
    if (!enforceSyncResult) return () => factory();
    return () => rejectAsyncNonSingletonResult(token, factory());
  }

  if (count === 1) {
    const f0 = resolveBindingFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    if (!enforceSyncResult) {
      return (s, ctx, r1) => factory(f0 !== undefined ? f0(s, ctx, r1) : v0);
    }
    return (s, ctx, r1) =>
      rejectAsyncNonSingletonResult(token, factory(f0 !== undefined ? f0(s, ctx, r1) : v0));
  }

  if (count === 2) {
    const f0 = resolveBindingFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    const f1 = resolveBindingFn(bindings[1]!);
    const v1 = bindingToConst(bindings[1]!);
    if (!enforceSyncResult) {
      return (s, ctx, r1) =>
        factory(f0 !== undefined ? f0(s, ctx, r1) : v0, f1 !== undefined ? f1(s, ctx, r1) : v1);
    }
    return (s, ctx, r1) =>
      rejectAsyncNonSingletonResult(
        token,
        factory(f0 !== undefined ? f0(s, ctx, r1) : v0, f1 !== undefined ? f1(s, ctx, r1) : v1),
      );
  }

  const fns = bindings.map(resolveBindingFn);
  const vals = bindings.map(bindingToConst);
  return (s, ctx, r1) => {
    const args = new Array<unknown>(count);
    for (let i = 0; i < count; i++) {
      const fn = fns[i];
      args[i] = fn !== undefined ? fn(s, ctx, r1) : vals[i];
    }
    const res = factory(...args);
    return enforceSyncResult ? rejectAsyncNonSingletonResult(token, res) : res;
  };
}

export function wrapTransientDisposable(
  rawFactory: RawResolverFn,
  isDynamic: boolean,
): RawResolverFn {
  if (isDynamic) {
    return (s, ctx, r1) => {
      const inst = rawFactory(s, ctx, r1);
      trackDynamicTransientDisposable(Array.isArray(s) ? s : undefined, inst);
      return inst;
    };
  }
  return (s, ctx, r1) => {
    const inst = rawFactory(s, ctx, r1);
    trackTransientDisposable(Array.isArray(s) ? s : undefined, inst);
    return inst;
  };
}

export function isTokenPotentiallyDisposable(record: ProviderRecord): boolean {
  if ('useClass' in record.provider) {
    return hasPrototypeOnRequestEnd(record.provider.useClass);
  }
  return 'useFactory' in record.provider;
}

export function getRecordDisposerKind(
  record: ProviderRecord,
): 'onRequestEnd' | 'asyncDispose' | 'dispose' | 'dynamic' {
  if ('useClass' in record.provider) {
    const kind = getPrototypeDisposerKind(record.provider.useClass);
    return kind === 'none' ? 'dynamic' : kind;
  }
  return 'dynamic';
}
