import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ColdCompilerPlugin } from '../compiler/compiler-registry';

const COMPILER_PLUGIN_KEY = Symbol.for('nextrush.core.compilerPlugin');

function createStubPlugin(): ColdCompilerPlugin {
  return {
    runPlanObservers: () => {
      throw new Error('stub');
    },
    defaultPlanObservers: [],
    createTelemetryEnvelope: () => (inner) => inner,
    readTelemetryCarrier: () => undefined,
    finalizeTelemetryCarrier: () => undefined,
    expandInlineContractEntries: (entries) => [...entries] as never,
  };
}

describe('compiler plugin registry across module instances', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, COMPILER_PLUGIN_KEY);
    vi.resetModules();
  });

  it('shares registered compiler plugin across separately evaluated module instances', async () => {
    const first = await import('../compiler/compiler-registry');
    const plugin = createStubPlugin();
    first.registerCompilerPlugin(plugin);

    vi.resetModules();
    const second = await import('../compiler/compiler-registry');

    expect(second.getCompilerPlugin()).toBe(plugin);
    expect(second.requireCompilerPlugin('plan observers')).toBe(plugin);
  });

  it('throws NR_COMPILER_NOT_REGISTERED when no plugin is registered', async () => {
    vi.resetModules();
    const registry = await import('../compiler/compiler-registry');

    expect(registry.getCompilerPlugin()).toBeUndefined();
    expect(() => registry.requireCompilerPlugin('plan observers')).toThrowError(
      /Cold compiler plugin is not registered/
    );
  });
});
