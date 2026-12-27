import type { ObserveHandle } from './observe-handle';

interface ObserveAlsStore {
  getStore(): ObserveHandle | undefined;
  run<R>(store: ObserveHandle, fn: () => R): R;
}

let observeAlsStore: ObserveAlsStore | undefined;
let observeAlsChecked = false;
let observeAlsUsed = false;

function ensureObserveAls(): ObserveAlsStore | undefined {
  if (observeAlsChecked) return observeAlsStore;
  observeAlsChecked = true;
  const g = globalThis as {
    readonly AsyncLocalStorage?: new <T>() => {
      getStore(): T | undefined;
      run<R>(store: T, fn: () => R): R;
    };
    readonly process?: {
      readonly getBuiltinModule?: (id: string) =>
        | {
            readonly AsyncLocalStorage?: new <T>() => {
              getStore(): T | undefined;
              run<R>(store: T, fn: () => R): R;
            };
          }
        | undefined;
    };
  };
  const AlsCtor =
    g.AsyncLocalStorage ?? g.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
  if (typeof AlsCtor === 'function') {
    observeAlsStore = new AlsCtor<ObserveHandle>();
  }
  return observeAlsStore;
}

export function getActiveObserveHandle(): ObserveHandle | undefined {
  if (!observeAlsUsed) return undefined;
  return observeAlsStore?.getStore();
}

export function runWithObserveHandle<R>(handle: ObserveHandle, fn: () => R): R {
  const store = ensureObserveAls();
  if (store === undefined) return fn();
  observeAlsUsed = true;
  return store.run(handle, fn);
}
