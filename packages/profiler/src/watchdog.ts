import type {
  CheckFn,
  HeapDiffEntry,
  HeapDiffReport,
  HeapSlopeReport,
  HeapSnapshotObjectCount,
  MemorySample,
  SmapsRollup,
  WatchdogInstance,
  WatchdogOptions,
} from './types';

export function parseSmapsRollup(raw: string): SmapsRollup | undefined {
  let pssBytes: number | undefined;
  let privateDirtyBytes: number | undefined;
  let sharedCleanBytes: number | undefined;

  for (const line of raw.split('\n')) {
    const match = /^(Pss|Private_Dirty|Shared_Clean):\s+(\d+)\s+kB/i.exec(line.trim());
    if (!match) continue;
    const key = match[1];
    const kb = Number(match[2]);
    if (!Number.isFinite(kb)) continue;
    const bytes = kb * 1024;
    if (key === 'Pss') pssBytes = bytes;
    else if (key === 'Private_Dirty') privateDirtyBytes = bytes;
    else if (key === 'Shared_Clean') sharedCleanBytes = bytes;
  }

  if (pssBytes === undefined && privateDirtyBytes === undefined && sharedCleanBytes === undefined) {
    return undefined;
  }

  return {
    pssBytes: pssBytes ?? 0,
    privateDirtyBytes: privateDirtyBytes ?? 0,
    sharedCleanBytes: sharedCleanBytes ?? 0,
  };
}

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

async function defaultSampleMemory(
  readSmaps: () => Promise<SmapsRollup | undefined> | SmapsRollup | undefined,
): Promise<MemorySample | undefined> {
  const proc = (
    globalThis as {
      process?: {
        memoryUsage?: () => {
          rss: number;
          heapTotal: number;
          heapUsed: number;
          external: number;
          arrayBuffers: number;
        };
      };
    }
  ).process;

  const deno = (
    globalThis as {
      Deno?: {
        memoryUsage?: () => {
          rss: number;
          heapTotal: number;
          heapUsed: number;
          external: number;
        };
      };
    }
  ).Deno;

  let base:
    | { rss: number; heapTotal: number; heapUsed: number; external: number; arrayBuffers: number }
    | undefined;

  if (typeof proc?.memoryUsage === 'function') {
    base = proc.memoryUsage();
  } else if (typeof deno?.memoryUsage === 'function') {
    try {
      const mem = deno.memoryUsage();
      base = {
        rss: mem.rss,
        heapTotal: mem.heapTotal,
        heapUsed: mem.heapUsed,
        external: mem.external,
        arrayBuffers: 0,
      };
    } catch {
      return undefined;
    }
  }

  if (!base) {
    return undefined;
  }

  const smaps = await readSmaps();
  return {
    timestampMs: Date.now(),
    rss: base.rss,
    heapTotal: base.heapTotal,
    heapUsed: base.heapUsed,
    external: base.external,
    arrayBuffers: base.arrayBuffers,
    ...(smaps
      ? {
          pssBytes: smaps.pssBytes,
          privateDirtyBytes: smaps.privateDirtyBytes,
          sharedCleanBytes: smaps.sharedCleanBytes,
        }
      : {}),
  };
}

function countTrailingConsecutiveIncreases(
  samples: readonly MemorySample[],
  selector: (s: MemorySample) => number,
  minDelta: number,
): { count: number; avgSlope: number } {
  if (samples.length < 2) {
    return { count: 0, avgSlope: 0 };
  }
  let count = 0;
  let totalDelta = 0;
  for (let i = samples.length - 1; i >= 1; i--) {
    const curr = samples[i];
    const prev = samples[i - 1];
    if (!curr || !prev) break;
    const delta = selector(curr) - selector(prev);
    if (delta >= minDelta) {
      count++;
      totalDelta += delta;
    } else {
      break;
    }
  }
  return { count, avgSlope: count > 0 ? totalDelta / count : 0 };
}

export function createWatchdog(options: WatchdogOptions = {}): WatchdogInstance {
  const sampleIntervalMs = options.sampleIntervalMs ?? 30_000;
  const requiredConsecutive = Math.max(2, options.consecutiveSlopeThreshold ?? 5);
  const minSlopeBytes = options.minSlopeBytesPerSample ?? 65_536;
  const maxSamples = Math.max(requiredConsecutive + 2, options.maxSamples ?? 64);
  const readSmaps = options.readSmapsRollup ?? defaultReadSmapsRollup;
  const sampleFn = options.sampleFn ?? (() => defaultSampleMemory(readSmaps));

  const samples: MemorySample[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let wasHealthy = true;

  const heapSlopeReport = (): HeapSlopeReport => {
    const latest = samples[samples.length - 1];
    const heapTrend = countTrailingConsecutiveIncreases(samples, (s) => s.heapUsed, minSlopeBytes);
    if (heapTrend.count >= requiredConsecutive) {
      return {
        healthy: false,
        diagnosis: 'managed-heap-leak',
        consecutiveIncreases: heapTrend.count,
        requiredConsecutive,
        slopeBytesPerSample: Math.round(heapTrend.avgSlope),
        sampleCount: samples.length,
        ...(latest ? { latest } : {}),
        recommendation:
          'Managed heapUsed grew consecutively. Capture a 3-snapshot heap diff with analyzeHeapDiff() to isolate retained object types.',
      };
    }

    const nativeTrend = countTrailingConsecutiveIncreases(
      samples,
      (s) => s.privateDirtyBytes ?? s.rss,
      minSlopeBytes,
    );
    if (nativeTrend.count >= requiredConsecutive) {
      return {
        healthy: false,
        diagnosis: 'native-allocator-fragmentation',
        consecutiveIncreases: nativeTrend.count,
        requiredConsecutive,
        slopeBytesPerSample: Math.round(nativeTrend.avgSlope),
        sampleCount: samples.length,
        ...(latest ? { latest } : {}),
        recommendation:
          'RSS/USS grew consecutively while managed heapUsed remained flat (likely native allocator fragmentation or external buffer retention). Try LD_PRELOAD=libmimalloc.so or MALLOC_ARENA_MAX=2.',
      };
    }

    return {
      healthy: true,
      diagnosis: 'healthy',
      consecutiveIncreases: Math.max(heapTrend.count, nativeTrend.count),
      requiredConsecutive,
      slopeBytesPerSample: Math.round(
        heapTrend.count >= nativeTrend.count ? heapTrend.avgSlope : nativeTrend.avgSlope,
      ),
      sampleCount: samples.length,
      ...(latest ? { latest } : {}),
    };
  };

  const recordSample = async (): Promise<MemorySample | undefined> => {
    const raw = await sampleFn();
    if (!raw) return undefined;
    const traceCtx = options.getTraceContext?.();
    const s: MemorySample =
      traceCtx && (raw.traceId === undefined || raw.spanId === undefined)
        ? {
            ...raw,
            ...(raw.traceId !== undefined
              ? { traceId: raw.traceId }
              : traceCtx.traceId !== undefined
                ? { traceId: traceCtx.traceId }
                : {}),
            ...(raw.spanId !== undefined
              ? { spanId: raw.spanId }
              : traceCtx.spanId !== undefined
                ? { spanId: traceCtx.spanId }
                : {}),
          }
        : raw;
    samples.push(s);
    if (samples.length > maxSamples) {
      samples.splice(0, samples.length - maxSamples);
    }
    const report = heapSlopeReport();
    if (wasHealthy && !report.healthy) {
      wasHealthy = false;
      if (options.onProfileTrigger) {
        Promise.resolve(options.onProfileTrigger(report)).catch(() => undefined);
      }
    } else if (report.healthy) {
      wasHealthy = true;
    }
    return s;
  };

  const start = (): void => {
    if (timer !== undefined) return;
    timer = setInterval(() => {
      void recordSample().catch((err: unknown) => {
        options.onSampleError?.(err);
      });
    }, sampleIntervalMs);
    (timer as { unref?: () => void }).unref?.();
  };

  const stop = (): void => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  if (options.autoStart) {
    start();
  }

  return {
    sample: recordSample,
    start,
    stop,
    healthCheck(): CheckFn {
      return (signal?: AbortSignal): boolean => {
        if (signal?.aborted) return false;
        return heapSlopeReport().healthy;
      };
    },
    heapSlopeReport,
    getSamples(): readonly MemorySample[] {
      return samples.slice();
    },
  };
}

export function analyzeHeapDiff(
  snapshot1: HeapSnapshotObjectCount,
  snapshot2: HeapSnapshotObjectCount,
  snapshot3: HeapSnapshotObjectCount,
): HeapDiffReport {
  const entries: HeapDiffEntry[] = [];

  for (const name of Object.keys(snapshot3)) {
    const count1 = snapshot1[name] ?? 0;
    const count2 = snapshot2[name] ?? 0;
    const count3 = snapshot3[name] ?? 0;
    if (count2 > count1 && count3 > count2) {
      entries.push({
        name,
        count1,
        count2,
        count3,
        delta12: count2 - count1,
        delta23: count3 - count2,
        persistentGrowth: count3 - count1,
      });
    }
  }

  entries.sort((a, b) => b.persistentGrowth - a.persistentGrowth || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const topNames = entries
    .slice(0, 5)
    .map((e) => `${e.name} (+${String(e.persistentGrowth)})`)
    .join(', ');

  return {
    totalPersistentTypes: entries.length,
    entries,
    summary:
      entries.length === 0
        ? 'No object types exhibited persistent monotonic growth across all 3 snapshots.'
        : `Detected ${String(entries.length)} persistently growing type(s): ${topNames}`,
  };
}
