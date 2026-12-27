import { createProfileHandler } from './handler';
import { selectProfilerDriver } from './registry';
import type {
  ProfileCaptureOptions,
  ProfileCaptureResult,
  ProfilerHandlerOptions,
  ProfilerInstance,
  ProfilerOptions,
  SmapsRollup,
  WatchdogInstance,
  WatchdogOptions,
} from './types';
import { createWatchdog as createPortableWatchdog, parseSmapsRollup } from './watchdog';

async function defaultReadSmapsRollup(): Promise<SmapsRollup | undefined> {
  try {
    const modName = 'node:fs/promises';
    const fs = (await import(/* @vite-ignore */ modName)) as {
      readFile(path: string, enc: string): Promise<string>;
    };
    const raw = await fs.readFile('/proc/self/smaps_rollup', 'utf8');
    return parseSmapsRollup(raw);
  } catch {
    return undefined;
  }
}

export function createWatchdog(options: WatchdogOptions = {}): WatchdogInstance {
  return createPortableWatchdog({
    readSmapsRollup: defaultReadSmapsRollup,
    ...options,
  });
}

export function createProfiler(options: ProfilerOptions = {}): ProfilerInstance {
  const driver =
    options.driver ??
    selectProfilerDriver({
      ...(options.capabilities ? { capabilities: options.capabilities } : {}),
      ...(options.runtime !== undefined ? { runtime: options.runtime } : {}),
    });

  const watchdog = createWatchdog({
    ...options.watchdog,
    ...(options.watchdog?.sampleFn === undefined
      ? {
          sampleFn: async () => {
            const stats = await driver.sampleHeapStats();
            if (!stats) return undefined;
            return {
              timestampMs: Date.now(),
              rss: stats.rss ?? stats.heapTotal,
              heapTotal: stats.heapTotal,
              heapUsed: stats.heapUsed,
              external: stats.external ?? 0,
              arrayBuffers: stats.arrayBuffers ?? 0,
            };
          },
        }
      : {}),
  });

  const instance: ProfilerInstance = {
    driver,
    watchdog,
    capture(captureOptions?: ProfileCaptureOptions): Promise<ProfileCaptureResult> {
      return driver.captureCpuProfile(captureOptions);
    },
    healthCheck() {
      return watchdog.healthCheck();
    },
    heapSlopeReport() {
      return watchdog.heapSlopeReport();
    },
    handler(handlerOptions?: ProfilerHandlerOptions) {
      return createProfileHandler(instance, {
        allowInProduction: options.allowInProduction,
        environment: options.environment,
        maxCaptureDurationMs: options.maxCaptureDurationMs,
        cooldownMs: options.cooldownMs,
        authorize: options.authorize,
        now: options.now,
        ...handlerOptions,
      });
    },
    shutdown(): void {
      watchdog.stop();
    },
  };

  return instance;
}

export { createBunJscDriver, type BunJscDriverDeps, type BunJscHeapStatsRaw, type BunJscModuleLike } from './drivers/bun-jsc';
export { createDenoV8Driver, type DenoGlobalLike, type DenoV8DriverDeps } from './drivers/deno-v8';
export { createEdgeStubDriver } from './drivers/edge-stub';
export {
  createNodeV8Driver,
  type NodeEldHistogramLike,
  type NodeInspectorSessionLike,
  type NodeV8DriverDeps,
} from './drivers/node-v8';
export {
  formatCpuProfileJson,
  formatProfileMarkdown,
  summarizeCpuProfile,
  type SummarizeProfileMeta,
} from './formatters';
export { createProfileHandler } from './handler';
export { selectProfilerDriver, type RegistryOptions } from './registry';
export {
  ProfilerConfigError,
  type CheckFn,
  type CpuProfile,
  type CpuProfileNode,
  type EventLoopDelaySnapshot,
  type HeapDiffEntry,
  type HeapDiffReport,
  type HeapSlopeReport,
  type HeapSnapshotObjectCount,
  type HeapStatsSnapshot,
  type MemoryDiagnosis,
  type MemorySample,
  type ProfileCallFrame,
  type ProfileCaptureOptions,
  type ProfileCaptureResult,
  type ProfileHotFrame,
  type ProfileSummary,
  type ProfilerDriver,
  type ProfilerDriverId,
  type ProfilerErrorCode,
  type ProfilerFormat,
  type ProfilerHandlerOptions,
  type ProfilerInstance,
  type ProfilerOptions,
  type SmapsRollup,
  type SupportedProfileResult,
  type UnsupportedProfileResult,
  type WatchdogInstance,
  type WatchdogOptions,
} from './types';
export { analyzeHeapDiff, parseSmapsRollup } from './watchdog';
