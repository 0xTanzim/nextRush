import { getRuntime, getRuntimeCapabilities } from '@nextrush/runtime';
import type { RuntimeCapabilities } from '@nextrush/types';

import { createBunJscDriver } from './drivers/bun-jsc';
import { createDenoV8Driver } from './drivers/deno-v8';
import { createEdgeStubDriver } from './drivers/edge-stub';
import { createNodeV8Driver } from './drivers/node-v8';
import type { ProfilerDriver } from './types';

export interface RegistryOptions {
  readonly capabilities?: RuntimeCapabilities;
  readonly runtime?: string;
}

export function selectProfilerDriver(options: RegistryOptions = {}): ProfilerDriver {
  const caps = options.capabilities ?? getRuntimeCapabilities();
  const runtime = options.runtime ?? getRuntime();

  if (caps.denoMemory) {
    return createDenoV8Driver(runtime);
  }
  if (caps.jscProfiler) {
    return createBunJscDriver(runtime);
  }
  if (caps.v8Profiler) {
    return createNodeV8Driver(runtime);
  }
  return createEdgeStubDriver(runtime);
}
