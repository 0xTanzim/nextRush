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

export interface BunJscTraceFrameRaw {
  readonly sourceID?: number;
  readonly name?: string;
  readonly location?: string;
  readonly sourceURL?: string;
  readonly line?: number;
  readonly column?: number;
  readonly category?: string;
  readonly flags?: number;
}

export interface BunJscTraceRaw {
  readonly timestamp?: number;
  readonly frames?: readonly BunJscTraceFrameRaw[];
}

export interface BunJscSourceRaw {
  readonly sourceID?: number;
  readonly url?: string;
}

export interface BunJscTracesResultRaw {
  readonly interval?: number;
  readonly traces?: readonly BunJscTraceRaw[];
  readonly sources?: readonly BunJscSourceRaw[];
}

export interface BunJscModuleLike {
  heapStats(): BunJscHeapStatsRaw;
  startSamplingProfiler?: () => void;
  samplingProfilerStackTraces?: () => readonly string[] | BunJscTracesResultRaw;
}

export interface BunJscDriverDeps {
  loadJsc?: () => Promise<BunJscModuleLike | undefined>;
}

import { waitWithSignal } from './_shared';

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

interface ProfileNodeMutable {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
  hitCount: number;
  children: number[];
}

function drainSamplingTraces(jsc: BunJscModuleLike): unknown {
  if (typeof jsc.samplingProfilerStackTraces !== 'function') {
    return undefined;
  }
  try {
    jsc.samplingProfilerStackTraces();
    return undefined;
  } catch (err) {
    return err;
  }
}

function createRootNodes(): ProfileNodeMutable[] {
  return [
    {
      id: 1,
      callFrame: { functionName: '(root)', url: '', lineNumber: 0, columnNumber: 0 },
      hitCount: 0,
      children: [],
    },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringTracesToCpuProfile(
  traces: readonly unknown[],
  startTimeUs: number,
  endTimeUs: number,
): CpuProfile {
  const frameIds = new Map<string, number>();
  const nodes = createRootNodes();
  const samples: number[] = [];

  for (const trace of traces) {
    if (typeof trace !== 'string') continue;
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

function structuredTracesToCpuProfile(
  raw: BunJscTracesResultRaw,
  startTimeUs: number,
  endTimeUs: number,
): CpuProfile {
  const nodes = createRootNodes();
  const samples: number[] = [];
  const childByKey = new Map<string, number>();
  const sourcesById = new Map<number, string>();

  if (Array.isArray(raw.sources)) {
    for (const source of raw.sources) {
      if (isRecord(source) && typeof source.sourceID === 'number' && typeof source.url === 'string') {
        sourcesById.set(source.sourceID, source.url);
      }
    }
  }

  const traces = raw.traces ?? [];
  for (const trace of traces) {
    if (!isRecord(trace) || !Array.isArray(trace.frames) || trace.frames.length === 0) {
      continue;
    }

    let parentId = 1;
    // Bun JSC reports frames inner-to-outer; walk outer-to-inner to preserve total hit attribution.
    for (let i = trace.frames.length - 1; i >= 0; i--) {
      const frame = trace.frames[i] as BunJscTraceFrameRaw | undefined;
      if (!isRecord(frame)) continue;

      const functionName =
        typeof frame.name === 'string' && frame.name.length > 0 ? frame.name : '(anonymous)';
      const url =
        typeof frame.sourceURL === 'string' && frame.sourceURL.length > 0
          ? frame.sourceURL
          : typeof frame.sourceID === 'number'
            ? (sourcesById.get(frame.sourceID) ?? 'bun:jsc')
            : 'bun:jsc';
      const lineNumber =
        typeof frame.line === 'number' && Number.isFinite(frame.line)
          ? Math.max(0, frame.line - 1)
          : 0;
      const columnNumber =
        typeof frame.column === 'number' && Number.isFinite(frame.column)
          ? Math.max(0, frame.column - 1)
          : 0;

      const key = `${String(parentId)}\0${functionName}\0${url}\0${String(lineNumber)}\0${String(columnNumber)}`;
      let nodeId = childByKey.get(key);
      if (nodeId === undefined) {
        nodeId = nodes.length + 1;
        childByKey.set(key, nodeId);
        nodes.push({
          id: nodeId,
          callFrame: { functionName, url, lineNumber, columnNumber },
          hitCount: 0,
          children: [],
        });
        nodes[parentId - 1]?.children.push(nodeId);
      }
      parentId = nodeId;
    }

    if (parentId !== 1) {
      const leaf = nodes[parentId - 1];
      if (leaf) {
        leaf.hitCount++;
      }
      samples.push(parentId);
    }
  }

  return {
    nodes,
    startTime: startTimeUs,
    endTime: endTimeUs,
    samples,
  };
}

function parseTracesToCpuProfile(
  raw: unknown,
  startTimeUs: number,
  endTimeUs: number,
): CpuProfile | undefined {
  if (Array.isArray(raw)) {
    return stringTracesToCpuProfile(raw, startTimeUs, endTimeUs);
  }
  if (isRecord(raw)) {
    if (Array.isArray(raw.traces)) {
      return structuredTracesToCpuProfile(raw, startTimeUs, endTimeUs);
    }
    if (Object.keys(raw).length === 0) {
      return {
        nodes: createRootNodes(),
        startTime: startTimeUs,
        endTime: endTimeUs,
        samples: [],
      };
    }
  }
  return undefined;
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
          typeof err === 'object' && err !== null && 'code' in err && typeof (err).code === 'string'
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
      let profilerStarted = false;
      let tracesDrained = false;

      try {
        if (typeof jsc.startSamplingProfiler === 'function') {
          jsc.startSamplingProfiler();
          profilerStarted = true;
        }

        await waitWithSignal(durationMs, options.signal);

        const rawTraces =
          typeof jsc.samplingProfilerStackTraces === 'function'
            ? jsc.samplingProfilerStackTraces()
            : [];
        tracesDrained = true;
        const endUs = Date.now() * 1000;
        const elapsedMs = Math.max(1, Math.round((endUs - startUs) / 1000));
        const profile = parseTracesToCpuProfile(rawTraces, startUs, endUs);
        if (!profile) {
          return {
            supported: false,
            reason: 'PROFILER_UNAVAILABLE',
            runtime,
            driver: 'none',
            recommendation:
              'bun:jsc samplingProfilerStackTraces() returned an unsupported payload shape.',
          };
        }

        const heap =
          typeof jsc.heapStats === 'function' ? toHeapStatsSnapshot(jsc.heapStats()) : undefined;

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
          typeof err === 'object' && err !== null && 'code' in err && typeof (err).code === 'string'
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
      } finally {
        if (profilerStarted && !tracesDrained) {
          drainSamplingTraces(jsc);
        }
      }
    },
  };
}
