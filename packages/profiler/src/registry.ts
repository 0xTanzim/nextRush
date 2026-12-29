import { capabilitiesFor, getRuntime, getRuntimeCapabilities } from '@nextrush/runtime/core';
import type { Runtime, RuntimeCapabilities } from '@nextrush/types';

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
  const runtime = options.runtime ?? getRuntime();
  const caps =
    options.capabilities ??
    (options.runtime !== undefined ? capabilitiesFor(options.runtime as Runtime) : getRuntimeCapabilities());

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
