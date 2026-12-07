import { formatProfileMarkdown, summarizeCpuProfile } from '../formatters';
import type {
  CpuProfile,
  HeapStatsSnapshot,
  ProfileCaptureOptions,
  ProfileCaptureResult,
  ProfilerDriver,
} from '../types';

export interface BunJscHeapStatsRaw {
  readonly heapSize?: number;
  readonly heapCapacity?: number;
  readonly extraMemorySize?: number;
  readonly objectCount?: number;
}

export interface BunJscModuleLike {
  heapStats(): BunJscHeapStatsRaw;
  startSamplingProfiler?: () => void;
  samplingProfilerStackTraces?: () => readonly string[];
}

export interface BunJscDriverDeps {
  loadJsc?: () => Promise<BunJscModuleLike | undefined>;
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

async function defaultLoadJsc(): Promise<BunJscModuleLike | undefined> {
  try {
    const specifier = 'bun:jsc';
    const mod = (await import(/* @vite-ignore */ specifier)) as unknown as BunJscModuleLike;
    return mod;
  } catch {
    return undefined;
  }
}

function toHeapStatsSnapshot(raw: BunJscHeapStatsRaw): HeapStatsSnapshot {
  const heapUsed = raw.heapSize ?? 0;
  const heapTotal = raw.heapCapacity ?? heapUsed;
  return {
    heapUsed,
    heapTotal,
    ...(raw.extraMemorySize !== undefined ? { external: raw.extraMemorySize } : {}),
    ...(raw.objectCount !== undefined ? { objectCount: raw.objectCount } : {}),
  };
}

function tracesToCpuProfile(
  traces: readonly string[],
  startTimeUs: number,
  endTimeUs: number,
): CpuProfile {
  const frameIds = new Map<string, number>();
  const nodes: {
    id: number;
    callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
    hitCount: number;
    children: number[];
  }[] = [
    {
      id: 1,
      callFrame: { functionName: '(root)', url: '', lineNumber: 0, columnNumber: 0 },
      hitCount: 0,
      children: [],
    },
  ];
  const samples: number[] = [];

  for (const trace of traces) {
    const trimmed = trace.split('\n')[0]?.trim();
    const topFrame = trimmed && trimmed.length > 0 ? trimmed : '(anonymous)';
    let id = frameIds.get(topFrame);
    if (id === undefined) {
      id = nodes.length + 1;
      frameIds.set(topFrame, id);
      nodes.push({
        id,
        callFrame: { functionName: topFrame, url: 'bun:jsc', lineNumber: 0, columnNumber: 0 },
        hitCount: 0,
        children: [],
      });
      nodes[0]?.children.push(id);
    }
    const target = nodes[id - 1];
    if (target) {
      target.hitCount++;
    }
    samples.push(id);
  }

  return {
    nodes,
    startTime: startTimeUs,
    endTime: endTimeUs,
    samples,
  };
}

export function createBunJscDriver(runtime: string, deps: BunJscDriverDeps = {}): ProfilerDriver {
  const loadJsc = deps.loadJsc ?? defaultLoadJsc;

  return {
    id: 'bun-jsc',
    supported: true,

    async sampleHeapStats(): Promise<HeapStatsSnapshot | undefined> {
      try {
        const jsc = await loadJsc();
        if (!jsc || typeof jsc.heapStats !== 'function') {
          return undefined;
        }
        return toHeapStatsSnapshot(jsc.heapStats());
      } catch {
        return undefined;
      }
    },

    async captureCpuProfile(options: ProfileCaptureOptions = {}): Promise<ProfileCaptureResult> {
      let jsc: BunJscModuleLike | undefined;
      try {
        jsc = await loadJsc();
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
          recommendation: 'bun:jsc module failed to load in this environment.',
          cause: err,
          ...(errorCode !== undefined ? { errorCode } : {}),
        };
      }
      if (!jsc) {
        return {
          supported: false,
          reason: 'PROFILER_UNAVAILABLE',
          runtime,
          driver: 'none',
          recommendation: 'bun:jsc module is unavailable in this environment.',
        };
      }

      const durationMs = options.durationMs ?? 1000;
      const format = options.format ?? 'summary-json';
      const startUs = Date.now() * 1000;

      try {
        if (typeof jsc.startSamplingProfiler === 'function') {
          jsc.startSamplingProfiler();
        }

        await waitWithSignal(durationMs, options.signal);

        const traces =
          typeof jsc.samplingProfilerStackTraces === 'function'
            ? jsc.samplingProfilerStackTraces()
            : [];
        const endUs = Date.now() * 1000;
        const elapsedMs = Math.max(1, Math.round((endUs - startUs) / 1000));
        const heap =
          typeof jsc.heapStats === 'function' ? toHeapStatsSnapshot(jsc.heapStats()) : undefined;
        const profile = tracesToCpuProfile(traces, startUs, endUs);

        const summary = summarizeCpuProfile(profile, {
          driver: 'bun-jsc',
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
          driver: 'bun-jsc',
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
        const errorCode =
          typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
            ? (err as { code: string }).code
            : undefined;
        return {
          supported: false,
          reason: 'PROFILER_UNAVAILABLE',
          runtime,
          driver: 'none',
          recommendation: 'bun:jsc sampling profiler failed during capture.',
          cause: err,
          ...(errorCode !== undefined ? { errorCode } : {}),
        };
      }
    },
  };
}
