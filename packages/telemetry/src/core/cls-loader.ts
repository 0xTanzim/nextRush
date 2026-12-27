import type { ActiveSpanContextRef } from './span-record';

interface ActiveClsStore {
  get(): ActiveSpanContextRef | undefined;
  run<R>(value: ActiveSpanContextRef, fn: () => R): R;
}

interface ClsModule {
  readonly createClsStore?: (opts?: { readonly keys?: readonly string[] }) => {
    get(k: 'activeSpan'): ActiveSpanContextRef | undefined;
    run<R>(v: { activeSpan: ActiveSpanContextRef }, fn: () => R): R;
  };
}

export type ClsModuleLoader = () => Promise<ClsModule>;

let sampledClsStore: ActiveClsStore | undefined;
let clsUnavailable = false;
let clsLoadPromise: Promise<void> | undefined;
let activeSampledTraceCount = 0;

function canAttemptClsLoad(): boolean {
  const g = globalThis as {
    readonly process?: { readonly versions?: { readonly node?: unknown; readonly bun?: unknown } };
    readonly Deno?: unknown;
    readonly AsyncLocalStorage?: unknown;
  };
  return (
    typeof g.AsyncLocalStorage === 'function' ||
    g.process?.versions?.node !== undefined ||
    g.process?.versions?.bun !== undefined ||
    g.Deno !== undefined
  );
}

function defaultLoadClsModule(): Promise<ClsModule> {
  const clsPkgName = '@nextrush/cls';
  return import(clsPkgName) as Promise<ClsModule>;
}

function handleClsLoadError(error: unknown): void {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? (error as { readonly code?: unknown }).code
      : undefined;
  if (code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') {
    clsUnavailable = true;
    return;
  }
  globalThis.console.error('Failed to load @nextrush/cls for telemetry context propagation.', error);
}

export function ensureClsLoaded(loadModule: ClsModuleLoader = defaultLoadClsModule): Promise<void> {
  if (sampledClsStore !== undefined || clsUnavailable) {
    return Promise.resolve();
  }
  const g = globalThis as {
    readonly AsyncLocalStorage?: new <T>() => { getStore(): T | undefined; run<R>(store: T, fn: () => R): R };
    readonly process?: {
      readonly getBuiltinModule?: (id: string) =>
        | { readonly AsyncLocalStorage?: new <T>() => { getStore(): T | undefined; run<R>(store: T, fn: () => R): R } }
        | undefined;
    };
  };
  const AlsCtor = g.AsyncLocalStorage ?? g.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
  if (typeof AlsCtor === 'function') {
    const als = new AlsCtor<{ activeSpan: ActiveSpanContextRef }>();
    sampledClsStore = {
      get: () => als.getStore()?.activeSpan,
      run: (value, fn) => als.run({ activeSpan: value }, fn),
    };
    return Promise.resolve();
  }
  if (!canAttemptClsLoad()) {
    return Promise.resolve();
  }
  if (clsLoadPromise !== undefined) {
    return clsLoadPromise;
  }

  let rawImport: Promise<ClsModule>;
  try {
    rawImport = loadModule();
  } catch (error) {
    handleClsLoadError(error);
    return Promise.resolve();
  }

  const current: Promise<void> = rawImport
    .then((mod) => {
      if (clsLoadPromise === current) {
        clsLoadPromise = undefined;
      }
      if (typeof mod.createClsStore === 'function') {
        const store = mod.createClsStore({ keys: ['activeSpan'] });
        sampledClsStore = {
          get: () => store.get('activeSpan'),
          run: (value, fn) => store.run({ activeSpan: value }, fn),
        };
      } else {
        clsUnavailable = true;
      }
    })
    .catch((error: unknown) => {
      if (clsLoadPromise === current) {
        clsLoadPromise = undefined;
      }
      handleClsLoadError(error);
    });

  clsLoadPromise = current;
  return current;
}

export function ensureClsStoreLoaded(): void {
  void ensureClsLoaded();
}

ensureClsStoreLoaded();

export function isClsAvailable(): boolean {
  return sampledClsStore !== undefined;
}

export function isSampledTraceActive(): boolean {
  if (activeSampledTraceCount === 0) return false;
  return sampledClsStore?.get()?.sampled === true;
}

export function getActiveSpanRef(): ActiveSpanContextRef | undefined {
  if (activeSampledTraceCount === 0) return undefined;
  return sampledClsStore?.get();
}

export function getAmbientObserveHandle(): unknown {
  if (activeSampledTraceCount === 0) return undefined;
  return sampledClsStore?.get()?.observeHandle;
}

export function incrementSampledTraceCount(): void {
  activeSampledTraceCount += 1;
}

export function decrementSampledTraceCount(): void {
  if (activeSampledTraceCount > 0) {
    activeSampledTraceCount -= 1;
  }
}

export function runInAmbientSpanContext<R>(ref: ActiveSpanContextRef, fn: () => R): R {
  if (sampledClsStore === undefined) return fn();
  return sampledClsStore.run(ref, fn);
}
