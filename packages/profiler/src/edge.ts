import { createEdgeStubDriver } from './drivers/edge-stub';
import { createProfileHandler } from './handler';
import type {
  ProfileCaptureOptions,
  ProfileCaptureResult,
  ProfilerDriver,
  ProfilerHandlerOptions,
  ProfilerInstance,
  ProfilerOptions,
} from './types';
import { createWatchdog } from './watchdog';

export function selectProfilerDriver(options: { readonly runtime?: string } = {}): ProfilerDriver {
  return createEdgeStubDriver(options.runtime ?? 'edge');
}

export function createProfiler(options: ProfilerOptions = {}): ProfilerInstance {
  const driver = options.driver ?? createEdgeStubDriver(options.runtime ?? 'edge');

  const watchdog = createWatchdog({
    readSmapsRollup: () => undefined,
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

export { createEdgeStubDriver } from './drivers/edge-stub';
export {
  formatCpuProfileJson,
  formatProfileMarkdown,
  summarizeCpuProfile,
  type SummarizeProfileMeta,
} from './formatters';
export { createProfileHandler } from './handler';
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
export { analyzeHeapDiff, createWatchdog, parseSmapsRollup } from './watchdog';
