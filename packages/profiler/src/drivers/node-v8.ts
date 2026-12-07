import { formatProfileMarkdown, summarizeCpuProfile } from '../formatters';
import type {
  CpuProfile,
  EventLoopDelaySnapshot,
  HeapStatsSnapshot,
  ProfileCaptureOptions,
  ProfileCaptureResult,
  ProfilerDriver,
} from '../types';

export interface NodeInspectorSessionLike {
  connect(): void;
  disconnect(): void;
  post(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface NodeEldHistogramLike {
  enable(): void;
  disable(): void;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  percentile(p: number): number;
}

export interface NodeV8DriverDeps {
  createSession?: () => Promise<NodeInspectorSessionLike>;
  getHeapStatistics?: () => Promise<HeapStatsSnapshot | undefined>;
  monitorEventLoopDelay?: (durationMs: number) => Promise<EventLoopDelaySnapshot | undefined>;
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    (timer as { unref?: () => void }).unref?.();
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function defaultCreateSession(): Promise<NodeInspectorSessionLike> {
  const modName = 'node:inspector/promises';
  const inspector = (await import(/* @vite-ignore */ modName)) as { Session: new () => unknown };
  return new inspector.Session() as unknown as NodeInspectorSessionLike;
}

async function defaultGetHeapStatistics(): Promise<HeapStatsSnapshot | undefined> {
  try {
    const modName = 'node:v8';
    const v8 = (await import(/* @vite-ignore */ modName)) as {
      getHeapStatistics(): {
        used_heap_size: number;
        total_heap_size: number;
        heap_size_limit: number;
        malloced_memory: number;
      };
    };
    const stats = v8.getHeapStatistics();
    const procMem =
      typeof process !== 'undefined' && typeof process.memoryUsage === 'function'
        ? process.memoryUsage()
        : undefined;
    return {
      heapUsed: procMem?.heapUsed ?? stats.used_heap_size,
      heapTotal: procMem?.heapTotal ?? stats.total_heap_size,
      ...(procMem
        ? {
            external: procMem.external,
            rss: procMem.rss,
            arrayBuffers: procMem.arrayBuffers,
          }
        : {}),
      totalHeapSize: stats.total_heap_size,
      usedHeapSize: stats.used_heap_size,
      heapSizeLimit: stats.heap_size_limit,
      mallocedMemory: stats.malloced_memory,
    };
  } catch {
    return undefined;
  }
}

async function defaultMonitorEventLoopDelay(
  durationMs: number,
): Promise<EventLoopDelaySnapshot | undefined> {
  try {
    const modName = 'node:perf_hooks';
    const perfHooks = (await import(/* @vite-ignore */ modName)) as {
      monitorEventLoopDelay(opts: { resolution: number }): unknown;
    };
    const eld = perfHooks.monitorEventLoopDelay({ resolution: 10 }) as unknown as NodeEldHistogramLike;
    eld.enable();
    try {
      await waitWithSignal(Math.min(Math.max(durationMs, 10), 50));
    } finally {
      eld.disable();
    }
    const nsToMs = 1 / 1_000_000;
    return {
      minMs: Number.isFinite(eld.min) ? eld.min * nsToMs : 0,
      maxMs: Number.isFinite(eld.max) ? eld.max * nsToMs : 0,
      meanMs: Number.isFinite(eld.mean) ? eld.mean * nsToMs : 0,
      p50Ms: eld.percentile(50) * nsToMs,
      p99Ms: eld.percentile(99) * nsToMs,
    };
  } catch {
    return undefined;
  }
}

export function createNodeV8Driver(runtime: string, deps: NodeV8DriverDeps = {}): ProfilerDriver {
  const createSession = deps.createSession ?? defaultCreateSession;
  const getHeapStats = deps.getHeapStatistics ?? defaultGetHeapStatistics;
  const measureEld = deps.monitorEventLoopDelay ?? defaultMonitorEventLoopDelay;

  return {
    id: 'node-v8',
    supported: true,

    async sampleHeapStats(): Promise<HeapStatsSnapshot | undefined> {
      return getHeapStats();
    },

    async sampleEventLoopDelay(durationMs = 25): Promise<EventLoopDelaySnapshot | undefined> {
      return measureEld(durationMs);
    },

    async captureCpuProfile(options: ProfileCaptureOptions = {}): Promise<ProfileCaptureResult> {
      const durationMs = options.durationMs ?? 1000;
      const samplingIntervalUs = options.samplingIntervalUs ?? 1000;
      const format = options.format ?? 'summary-json';

      let session: NodeInspectorSessionLike;
      try {
        session = await createSession();
      } catch (err) {
        const errorCode =
          typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
            ? (err as { code: string }).code
            : undefined;
        return {
          supported: false,
          reason: 'PROFILER_UNAVAILABLE',
          runtime,
          driver: 'none',
          recommendation: 'node:inspector/promises is unavailable in this environment.',
          cause: err,
          ...(errorCode !== undefined ? { errorCode } : {}),
        };
      }

      session.connect();
      const startedAt = Date.now();
      try {
        await session.post('Profiler.enable');
        await session.post('Profiler.setSamplingInterval', { interval: samplingIntervalUs });
        await session.post('Profiler.start');

        const [eld] = await Promise.all([
          measureEld(durationMs),
          waitWithSignal(durationMs, options.signal),
        ]);

        const stopRes = await session.post('Profiler.stop');
        const profile = stopRes.profile as CpuProfile;
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const heap = await getHeapStats();

        const summary = summarizeCpuProfile(profile, {
          driver: 'node-v8',
          runtime,
          durationMs: elapsedMs,
          topN: options.topN,
          heap,
          eventLoopDelayMs: eld,
          traceId: options.traceId,
          spanId: options.spanId,
        });

        const markdown = format === 'markdown' ? formatProfileMarkdown(summary) : undefined;

        return {
          supported: true,
          driver: 'node-v8',
          runtime,
          durationMs: elapsedMs,
          format,
          ...(format === 'cpuprofile' ? { profile } : {}),
          summary,
          ...(markdown !== undefined ? { markdown } : {}),
          ...(heap ? { heap } : {}),
          ...(eld ? { eventLoopDelayMs: eld } : {}),
          ...(options.traceId ? { traceId: options.traceId } : {}),
          ...(options.spanId ? { spanId: options.spanId } : {}),
        };
      } finally {
        await session.post('Profiler.disable').catch(() => undefined);
        session.disconnect();
      }
    },
  };
}
