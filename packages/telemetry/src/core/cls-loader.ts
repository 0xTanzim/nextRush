import type { ActiveSpanContextRef } from './span-record';

interface ActiveClsStore {
  get(): ActiveSpanContextRef | undefined;
  run<R>(value: ActiveSpanContextRef, fn: () => R): R;
}

let sampledClsStore: ActiveClsStore | undefined;
let clsLoadAttempted = false;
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

export function ensureClsStoreLoaded(): void {
  if (clsLoadAttempted) return;
  clsLoadAttempted = true;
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
    return;
  }
  if (!canAttemptClsLoad()) return;
  const clsPkgName = '@nextrush/cls';
  void import(clsPkgName)
    .then((mod: { createClsStore?: (opts?: { keys?: readonly string[] }) => { get(k: 'activeSpan'): ActiveSpanContextRef | undefined; run<R>(v: { activeSpan: ActiveSpanContextRef }, fn: () => R): R } }) => {
      if (typeof mod.createClsStore === 'function') {
        const store = mod.createClsStore({ keys: ['activeSpan'] });
        sampledClsStore = {
          get: () => store.get('activeSpan'),
          run: (value, fn) => store.run({ activeSpan: value }, fn),
        };
      }
    })
    .catch((error: unknown) => {
      sampledClsStore = undefined;
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { readonly code?: unknown }).code
          : undefined;
      if (code !== 'MODULE_NOT_FOUND' && code !== 'ERR_MODULE_NOT_FOUND') {
        globalThis.console.error('Failed to load @nextrush/cls for telemetry context propagation.', error);
      }
    });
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
