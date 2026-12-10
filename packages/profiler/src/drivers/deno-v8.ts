import { formatProfileMarkdown, summarizeCpuProfile } from '../formatters';
import type {
  CpuProfile,
  HeapStatsSnapshot,
  ProfileCaptureOptions,
  ProfileCaptureResult,
  ProfilerDriver,
} from '../types';
import type { NodeInspectorSessionLike } from './node-v8';

export interface DenoGlobalLike {
  memoryUsage?: () => {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
  };
}

export interface DenoV8DriverDeps {
  getDeno?: () => DenoGlobalLike | undefined;
  createInspectorSession?: () => Promise<NodeInspectorSessionLike | undefined>;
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

function defaultGetDeno(): DenoGlobalLike | undefined {
  return (globalThis as { Deno?: DenoGlobalLike }).Deno;
}

async function defaultCreateInspectorSession(): Promise<NodeInspectorSessionLike | undefined> {
  try {
    const modName = 'node:inspector/promises';
    const inspector = (await import(/* @vite-ignore */ modName)) as { Session: new () => unknown };
    return new inspector.Session() as NodeInspectorSessionLike;
  } catch {
    return undefined;
  }
}

function readDenoMemorySafe(getDeno: () => DenoGlobalLike | undefined): HeapStatsSnapshot | undefined {
  try {
    const deno = getDeno();
    if (!deno || typeof deno.memoryUsage !== 'function') {
      return undefined;
    }
    const mem = deno.memoryUsage();
    return {
      rss: mem.rss,
      heapTotal: mem.heapTotal,
      heapUsed: mem.heapUsed,
      external: mem.external,
    };
  } catch {
    return undefined;
  }
}

function unavailableFromError(runtime: string, err: unknown): ProfileCaptureResult {
  const errorCode =
    typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
      ? err.code
      : undefined;
  return {
    supported: false,
    reason: 'PROFILER_UNAVAILABLE',
    runtime,
    driver: 'none',
    recommendation:
      'Deno inspector session failed or lacked permissions. Run with --inspect or use watchdog() for Deno.memoryUsage().',
    cause: err,
    ...(errorCode !== undefined ? { errorCode } : {}),
  };
}

export function createDenoV8Driver(runtime: string, deps: DenoV8DriverDeps = {}): ProfilerDriver {
  const getDeno = deps.getDeno ?? defaultGetDeno;
  const createSession = deps.createInspectorSession ?? defaultCreateInspectorSession;

  return {
    id: 'deno-v8',
    supported: true,

    sampleHeapStats(): Promise<HeapStatsSnapshot | undefined> {
      return Promise.resolve(readDenoMemorySafe(getDeno));
    },

    async captureCpuProfile(options: ProfileCaptureOptions = {}): Promise<ProfileCaptureResult> {
      const durationMs = options.durationMs ?? 1000;
      const samplingIntervalUs = options.samplingIntervalUs ?? 1000;
      const format = options.format ?? 'summary-json';

      let session: NodeInspectorSessionLike | undefined;
      try {
        session = await createSession();
      } catch (err) {
        return unavailableFromError(runtime, err);
      }
      if (!session) {
        return {
          supported: false,
          reason: 'PROFILER_UNAVAILABLE',
          runtime,
          driver: 'none',
          recommendation:
            'Deno inspector session is unavailable or blocked by permissions. Run with --inspect or use Deno.memoryUsage() via watchdog().',
        };
      }

      const startedAt = Date.now();
      try {
        session.connect();
        await session.post('Profiler.enable');
        await session.post('Profiler.setSamplingInterval', { interval: samplingIntervalUs });
        await session.post('Profiler.start');
        await waitWithSignal(durationMs, options.signal);
        const stopRes = await session.post('Profiler.stop');
        const profile = stopRes.profile as CpuProfile;
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const heap = readDenoMemorySafe(getDeno);

        const summary = summarizeCpuProfile(profile, {
          driver: 'deno-v8',
          runtime,
          durationMs: elapsedMs,
          topN: options.topN,
          heap,
          traceId: options.traceId,
          spanId: options.spanId,
        });

        const markdown = format === 'markdown' ? formatProfileMarkdown(summary) : undefined;

        return {
          supported: true,
          driver: 'deno-v8',
          runtime,
          durationMs: elapsedMs,
          format,
          ...(format === 'cpuprofile' ? { profile } : {}),
          summary,
          ...(markdown !== undefined ? { markdown } : {}),
          ...(heap ? { heap } : {}),
          ...(options.traceId ? { traceId: options.traceId } : {}),
          ...(options.spanId ? { spanId: options.spanId } : {}),
        };
      } catch (err) {
        return unavailableFromError(runtime, err);
      } finally {
        await session.post('Profiler.disable').catch(() => undefined);
        try {
          session.disconnect();
        } catch {
          void 0;
        }
      }
    },
  };
}
