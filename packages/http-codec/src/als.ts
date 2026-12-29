export interface LazyAlsStore<T> {
  getStore(): T | undefined;
  run<R>(store: T, fn: () => R): R;
}

export interface LazyAlsHandle<T> {
  get(): LazyAlsStore<T> | undefined;
  getStore(): T | undefined;
  run<R>(store: T, fn: () => R): R;
  isAvailable(): boolean;
  isUsed(): boolean;
}

type AlsConstructor = new <T>() => LazyAlsStore<T>;

function resolveAlsConstructor(): AlsConstructor | undefined {
  const g = globalThis as { readonly AsyncLocalStorage?: AlsConstructor };
  if (typeof g.AsyncLocalStorage === 'function') return g.AsyncLocalStorage;
  if (typeof process !== 'undefined') {
    const p = process as {
      readonly getBuiltinModule?: (id: string) =>
        | { readonly AsyncLocalStorage?: AlsConstructor }
        | undefined;
    };
    const ctor = p.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
    if (typeof ctor === 'function') return ctor;
  }
  return undefined;
}

export function createLazyAls<T>(): LazyAlsHandle<T> {
  let store: LazyAlsStore<T> | undefined;
  let checked = false;
  let used = false;

  const get = (): LazyAlsStore<T> | undefined => {
    if (checked) return store;
    checked = true;
    const AlsCtor = resolveAlsConstructor();
    if (AlsCtor !== undefined) {
      store = new AlsCtor<T>();
    }
    return store;
  };

  return {
    get,
    getStore(): T | undefined {
      if (!used) return undefined;
      return store?.getStore();
    },
    run<R>(value: T, fn: () => R): R {
      const active = get();
      if (active === undefined) return fn();
      used = true;
      return active.run(value, fn);
    },
    isAvailable(): boolean {
      return get() !== undefined;
    },
    isUsed(): boolean {
      return used && store !== undefined;
    },
  };
}
