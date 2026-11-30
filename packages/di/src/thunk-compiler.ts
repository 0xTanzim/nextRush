import { InvalidProviderError } from './errors.js';
import type { ProviderRecord } from './graph-analyzer.js';
import { getPrototypeDisposerKind, hasPrototypeOnRequestEnd } from './lifecycle.js';
import { isDelayedToken, unwrapDelayedToken } from './metadata.js';
import type {
  CompileOptions,
  CompiledContainer,
  Constructor,
  Container,
  InjectionDescriptor,
  Provider,
  RegisterOptions,
  Scope,
  Token,
} from './types.js';

/**
 * Internal resolver signature passing up to 3 values directly in CPU registers:
 * - `slotsOrReg0`: compact/full `slots[]` array OR SSA-hoisted shared diamond #0 (`reg0`)
 * - `ctxValue`: live `ROUTE_CONTEXT` passed directly without consuming a heap slot
 * - `reg1`: SSA-hoisted shared diamond #1 (`reg1`, Plan B-SSA-2)
 */
export type RawResolverFn = (
  slotsOrReg0?: unknown,
  ctxValue?: unknown,
  reg1?: unknown,
) => unknown;

/**
 * Shared module-level register readers (1 copy in L1 I-cache across all routes).
 */
export const CTX_RESOLVER: RawResolverFn = (_slots, ctxValue) => ctxValue;
export const REG0_RESOLVER: RawResolverFn = (reg0) => reg0;
export const REG1_RESOLVER: RawResolverFn = (_reg0, _ctx, reg1) => reg1;

export type ArgBinding =
  | { readonly kind: 'const'; readonly value: unknown }
  | { readonly kind: 'ctx' }
  | { readonly kind: 'reg0' }
  | { readonly kind: 'reg1' }
  | { readonly kind: 'fn'; readonly fn: RawResolverFn };

/**
 * Monomorphic 3-field container view for request-scoped `FactoryProvider`s.
 * Replaces 8x `.bind()` (10 heap objects per factory call) with 1 tiny fixed-shape object.
 */
export class ScopedContainerView implements Container {
  private readonly _base: Container;
  private readonly _rawResolvers: ReadonlyMap<Token, RawResolverFn>;
  private readonly _slots: unknown[];

  constructor(
    base: Container,
    rawResolvers: ReadonlyMap<Token, RawResolverFn>,
    slots: unknown[],
  ) {
    this._base = base;
    this._rawResolvers = rawResolvers;
    this._slots = slots;
  }

  register<T>(token: Token<T>, provider: Provider<T>, options?: RegisterOptions): this {
    this._base.register(token, provider, options);
    return this;
  }

  isRegistered(token: Token): boolean {
    return this._base.isRegistered(token);
  }

  resolve<T>(token: Token<T>): T {
    const compiledFn = this._rawResolvers.get(token);
    if (compiledFn) return compiledFn(this._slots) as T;
    return this._base.resolve(token);
  }

  async resolveAsync<T>(token: Token<T>): Promise<T> {
    return await this.resolve(token);
  }

  resolveAll<T>(token: Token<T>): T[] {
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

/**
 * Creates a lazy forwarding Proxy for `delay(() => Target)` circular references.
 */
export function createDelayedProxy(resolveTarget: () => object): object {
  let cached: object | undefined;
  const getTarget = (): object => {
    if (cached !== undefined) return cached;
    const resolved = resolveTarget();
    cached = resolved;
    return resolved;
  };

  return new Proxy(Object.create(null) as object, {
    get(_target, prop) {
      const instance = getTarget();
      const value = Reflect.get(instance, prop, instance);
      return typeof value === 'function' ? value.bind(instance) : value;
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
  return b.fn;
}

function bindingToConst(b: ArgBinding): unknown {
  return b.kind === 'const' ? b.value : undefined;
}

/**
 * Builds flat `ArgBinding[]` descriptors for a provider's dependencies, folding
 * singletons to constants and mapping `contextToken` / SSA-hoisted tokens to CPU registers.
 */
export function buildArgBindings(
  deps: readonly InjectionDescriptor[],
  records: ReadonlyMap<Token, ProviderRecord>,
  effectiveScopes: ReadonlyMap<Token, Scope>,
  singletons: ReadonlyMap<Token, unknown>,
  resolverMap: ReadonlyMap<Token, RawResolverFn>,
  contextToken?: Token,
  ssaReg0Token?: Token,
  ssaReg1Token?: Token,
): ArgBinding[] {
  return deps.map((dep): ArgBinding => {
    const delayed = isDelayedToken(dep.token);
    const targetToken = delayed ? unwrapDelayedToken(dep.token) : dep.token;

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
          createDelayedProxy(() => {
            const resolver = resolverMap.get(targetToken);
            const resolved = resolver ? resolver(slots, ctxValue, reg1) : undefined;
            if (resolved === undefined || resolved === null || typeof resolved !== 'object') {
              throw new InvalidProviderError(
                targetToken,
                'delay() target must resolve to an object instance',
              );
            }
            return resolved;
          }),
      };
    }

    if (targetScope === 'singleton') {
      return { kind: 'const', value: singletons.get(targetToken) };
    }

    return { kind: 'fn', fn: resolverMap.get(targetToken)! };
  });
}

/**
 * Compiles an arity-specialized class constructor thunk using Data-Oriented
 * flat closure slots (ZERO `ArgBinding` heap objects retained past boot,
 * direct CPU register passing for `ctxValue` and SSA-hoisted `reg0`/`reg1`).
 *
 * Uses strict 2-argument `(s, ctx)` closures by default (matching `resolve(slots, ctx)`
 * with ZERO JSC/V8 arity-mismatch padding!), and switches to 3-argument `(s, ctx, r1)`
 * ONLY when Plan B-SSA-2 hoists a second diamond dependency into `reg1`.
 */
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
    const f0 = b0.fn;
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
    if (f0 === undefined && f1 === undefined && f2 === undefined) {
      return () => new RawCtor(v0, v1, v2);
    }
    return useReg1
      ? (s, ctx, r1) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx, r1) : v0,
            f1 !== undefined ? f1(s, ctx, r1) : v1,
            f2 !== undefined ? f2(s, ctx, r1) : v2,
          )
      : (s, ctx) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx) : v0,
            f1 !== undefined ? f1(s, ctx) : v1,
            f2 !== undefined ? f2(s, ctx) : v2,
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
    if (f0 === undefined && f1 === undefined && f2 === undefined && f3 === undefined) {
      return () => new RawCtor(v0, v1, v2, v3);
    }
    return useReg1
      ? (s, ctx, r1) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx, r1) : v0,
            f1 !== undefined ? f1(s, ctx, r1) : v1,
            f2 !== undefined ? f2(s, ctx, r1) : v2,
            f3 !== undefined ? f3(s, ctx, r1) : v3,
          )
      : (s, ctx) =>
          new RawCtor(
            f0 !== undefined ? f0(s, ctx) : v0,
            f1 !== undefined ? f1(s, ctx) : v1,
            f2 !== undefined ? f2(s, ctx) : v2,
            f3 !== undefined ? f3(s, ctx) : v3,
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

/**
 * Compiles a FactoryProvider thunk that supports both `inject: [...]` arguments
 * and monomorphic `ScopedContainerView` resolution against active request slots.
 */
export function buildFactoryThunk(
  factory: (container: Container, ...deps: unknown[]) => unknown,
  bindings: readonly ArgBinding[],
  baseContainer: Container,
  rawResolvers: ReadonlyMap<Token, RawResolverFn>,
  usesRequest: boolean,
): RawResolverFn {
  const count = bindings.length;
  if (count === 0) {
    if (!usesRequest) return () => factory(baseContainer);
    return (slots) =>
      factory(
        Array.isArray(slots)
          ? new ScopedContainerView(baseContainer, rawResolvers, slots)
          : baseContainer,
      );
  }

  if (count === 1) {
    const f0 = bindingToFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    if (!usesRequest) {
      return (s, ctx, r1) => factory(baseContainer, f0 !== undefined ? f0(s, ctx, r1) : v0);
    }
    return (s, ctx, r1) =>
      factory(
        Array.isArray(s) ? new ScopedContainerView(baseContainer, rawResolvers, s) : baseContainer,
        f0 !== undefined ? f0(s, ctx, r1) : v0,
      );
  }

  if (count === 2) {
    const f0 = bindingToFn(bindings[0]!);
    const v0 = bindingToConst(bindings[0]!);
    const f1 = bindingToFn(bindings[1]!);
    const v1 = bindingToConst(bindings[1]!);
    return (s, ctx, r1) =>
      factory(
        usesRequest && Array.isArray(s)
          ? new ScopedContainerView(baseContainer, rawResolvers, s)
          : baseContainer,
        f0 !== undefined ? f0(s, ctx, r1) : v0,
        f1 !== undefined ? f1(s, ctx, r1) : v1,
      );
  }

  const fns = bindings.map(bindingToFn);
  const vals = bindings.map(bindingToConst);
  return (s, ctx, r1) => {
    const args = new Array<unknown>(count);
    for (let i = 0; i < count; i++) {
      const fn = fns[i];
      args[i] = fn !== undefined ? fn(s, ctx, r1) : vals[i];
    }
    const view =
      usesRequest && Array.isArray(s)
        ? new ScopedContainerView(baseContainer, rawResolvers, s)
        : baseContainer;
    return factory(view, ...args);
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
