import { afterEach, describe, expect, it, vi } from 'vitest';

type ClsLoaderModule = typeof import('../core/cls-loader') & {
  ensureClsLoaded?: (
    loadModule?: () => Promise<{
      createClsStore?: (opts?: { keys?: readonly string[] }) => {
        get(k: 'activeSpan'): { traceId: string; spanId: string; sampled: boolean } | undefined;
        run<R>(v: { activeSpan: { traceId: string; spanId: string; sampled: boolean } }, fn: () => R): R;
      };
    }>
  ) => Promise<void>;
};

const originalGetBuiltinModule = (process as { getBuiltinModule?: unknown }).getBuiltinModule;
const originalAsyncLocalStorage = (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage;
const originalVersionsDescriptor = Object.getOwnPropertyDescriptor(process, 'versions');
const originalDeno = (globalThis as { Deno?: unknown }).Deno;

function restoreGlobals(): void {
  if (originalGetBuiltinModule === undefined) {
    delete (process as { getBuiltinModule?: unknown }).getBuiltinModule;
  } else {
    (process as { getBuiltinModule?: unknown }).getBuiltinModule = originalGetBuiltinModule;
  }
  if (originalAsyncLocalStorage === undefined) {
    delete (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage;
  } else {
    (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = originalAsyncLocalStorage;
  }
  if (originalVersionsDescriptor) {
    Object.defineProperty(process, 'versions', originalVersionsDescriptor);
  }
  if (originalDeno === undefined) {
    delete (globalThis as { Deno?: unknown }).Deno;
  } else {
    (globalThis as { Deno?: unknown }).Deno = originalDeno;
  }
}

async function importFreshWithoutAls(): Promise<ClsLoaderModule> {
  vi.resetModules();
  delete (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage;
  delete (process as { getBuiltinModule?: unknown }).getBuiltinModule;
  delete (globalThis as { Deno?: unknown }).Deno;
  Object.defineProperty(process, 'versions', {
    configurable: true,
    value: {},
  });
  const mod = (await import('../core/cls-loader')) as ClsLoaderModule;
  Object.defineProperty(process, 'versions', {
    configurable: true,
    value: { node: '24.0.0' },
  });
  return mod;
}

describe('cls-loader retryable in-flight loading', () => {
  afterEach(() => {
    restoreGlobals();
    vi.restoreAllMocks();
  });

  it('retries after a transient import failure and succeeds on the next attempt', async () => {
    const mod = await importFreshWithoutAls();
    expect(typeof mod.ensureClsLoaded).toBe('function');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const backing = new Map<string, unknown>();
    let attempts = 0;

    const loader = async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('transient network or loader glitch');
      }
      return {
        createClsStore: () => ({
          get: (k: 'activeSpan') => backing.get(k) as { traceId: string; spanId: string; sampled: boolean } | undefined,
          run: <R>(v: { activeSpan: { traceId: string; spanId: string; sampled: boolean } }, fn: () => R): R => {
            backing.set('activeSpan', v.activeSpan);
            try {
              return fn();
            } finally {
              backing.delete('activeSpan');
            }
          },
        }),
      };
    };

    await mod.ensureClsLoaded!(loader);
    expect(attempts).toBe(1);
    expect(mod.isClsAvailable()).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    await mod.ensureClsLoaded!(loader);
    expect(attempts).toBe(2);
    expect(mod.isClsAvailable()).toBe(true);

    const ref = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), sampled: true };
    mod.incrementSampledTraceCount();
    try {
      mod.runInAmbientSpanContext(ref, () => {
        expect(mod.getActiveSpanRef()).toEqual(ref);
        expect(mod.isSampledTraceActive()).toBe(true);
      });
    } finally {
      mod.decrementSampledTraceCount();
    }
  });

  it('coalesces concurrent calls into a single in-flight import promise', async () => {
    const mod = await importFreshWithoutAls();
    expect(typeof mod.ensureClsLoaded).toBe('function');

    let attempts = 0;
    let resolveImport!: (val: {
      createClsStore: () => {
        get: () => undefined;
        run: <R>(_v: unknown, fn: () => R) => R;
      };
    }) => void;

    const loader = () => {
      attempts += 1;
      return new Promise<{
        createClsStore: () => {
          get: () => undefined;
          run: <R>(_v: unknown, fn: () => R) => R;
        };
      }>((resolve) => {
        resolveImport = resolve;
      });
    };

    const p1 = mod.ensureClsLoaded!(loader);
    const p2 = mod.ensureClsLoaded!(loader);
    expect(p1).toBe(p2);
    expect(attempts).toBe(1);

    resolveImport({
      createClsStore: () => ({
        get: () => undefined,
        run: (_v, fn) => fn(),
      }),
    });

    await Promise.all([p1, p2]);
    expect(mod.isClsAvailable()).toBe(true);
    expect(attempts).toBe(1);
  });

  it('latches unavailable cleanly on ERR_MODULE_NOT_FOUND without retrying or logging errors', async () => {
    const mod = await importFreshWithoutAls();
    expect(typeof mod.ensureClsLoaded).toBe('function');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let attempts = 0;
    const loader = async () => {
      attempts += 1;
      const err = Object.assign(new Error('Cannot find package @nextrush/cls'), {
        code: 'ERR_MODULE_NOT_FOUND',
      });
      throw err;
    };

    await mod.ensureClsLoaded!(loader);
    await mod.ensureClsLoaded!(loader);

    expect(attempts).toBe(1);
    expect(mod.isClsAvailable()).toBe(false);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('initializes synchronously via AsyncLocalStorage without waiting on dynamic import', async () => {
    vi.resetModules();
    const mod = (await import('../core/cls-loader')) as ClsLoaderModule;
    expect(mod.isClsAvailable()).toBe(true);

    const ref = { traceId: '1'.repeat(32), spanId: '2'.repeat(16), sampled: true };
    mod.incrementSampledTraceCount();
    try {
      mod.runInAmbientSpanContext(ref, () => {
        expect(mod.isSampledTraceActive()).toBe(true);
        expect(mod.getActiveSpanRef()).toEqual(ref);
      });
    } finally {
      mod.decrementSampledTraceCount();
    }
  });
});
