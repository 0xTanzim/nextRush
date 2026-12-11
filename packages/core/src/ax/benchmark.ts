import { NextRushError } from '@nextrush/errors';
import type {
  BenchmarkComparabilityKey,
  BenchmarkConfidence,
  BenchmarkDiffReport,
  BenchmarkEnvironment,
  BenchmarkExecutionMode,
  BenchmarkFilteredStats,
  BenchmarkMemoryStats,
  BenchmarkReport,
  BenchmarkRouteDiff,
  BenchmarkRouteQuality,
  BenchmarkRouteResult,
  BenchmarkSampleWindow,
  BenchmarkVerdict,
  MemoryProbe,
  ModelHashes,
  ProcessRunRecord,
} from '@nextrush/types';
import type { Application } from '../application';
import { buildApplicationModel } from './model';
import {
  computeLatencyPercentiles,
  computeLatencyQuality,
  cvPct,
  detectTukeyOutliers,
  mean,
  median,
  P99_MIN_OBSERVATIONS,
  stddev,
  welchTTest,
} from './benchmark-stats';

const DEFAULT_DURATION_MS = 500;
const DEFAULT_WARMUP_MS = 200;
const DEFAULT_MIN_WARMUP_REQUESTS = 200;
const DEFAULT_SAMPLES = 5;
const DEFAULT_MIN_REQUESTS_PER_SAMPLE = 200;
const DEFAULT_MAX_SAMPLE_DURATION_MS = 5_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESPONSE_BODY_BYTES = 1_048_576;
const DEFAULT_MAX_TOTAL_DURATION_MS = 60_000;
const DEFAULT_MAX_REQUESTS_PER_SAMPLE = 250_000;
const DEFAULT_LATENCY_RESERVOIR_CAP = 100_000;
const DEFAULT_MAX_CV_PCT = 20;
const DEFAULT_THRESHOLD_PCT = 10;
const DEFAULT_ALPHA = 0.05;
const DEFAULT_MAX_ERROR_RATE = 0;
const MAX_CONNECTIONS = 1_024;
const VALID_CONFIDENCE = new Set<string>(['high', 'moderate', 'low', 'insufficient']);
const MEMORY_NOTE = 'Unforced GC; steady-state delta excludes warmup allocations but includes benchmark buffers and opportunistic GC.';

export interface BenchmarkTarget {
  readonly method?: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

export interface BenchmarkOptions {
  readonly targets?: readonly BenchmarkTarget[];
  readonly exclude?: readonly string[];
  readonly executionMode?: BenchmarkExecutionMode;
  readonly durationMs?: number;
  readonly warmupMs?: number;
  readonly minWarmupRequests?: number;
  readonly samples?: number;
  readonly minRequestsPerSample?: number;
  readonly maxSampleDurationMs?: number;
  readonly connections?: number;
  readonly requestTimeoutMs?: number;
  readonly maxResponseBodyBytes?: number;
  readonly streamingPolicy?: 'first-chunk' | 'skip' | 'error';
  readonly maxTotalDurationMs?: number;
  readonly maxRequestsPerSample?: number;
  readonly maxCvPct?: number;
  readonly quickMode?: boolean;
  readonly memoryProbe?: MemoryProbe;
  readonly environment?: Partial<Omit<BenchmarkEnvironment, 'comparabilityKey'>> & {
    readonly comparabilityKey?: Partial<BenchmarkComparabilityKey>;
  };
  readonly signal?: AbortSignal;
  readonly requestExecutor?: (
    target: { readonly method: string; readonly path: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string },
    signal: AbortSignal,
  ) => Promise<Response>;
}

export interface AggregateProcessRunsOptions {
  readonly quickMode?: boolean;
  readonly maxCvPct?: number;
}

export interface BenchmarkCompareOptions {
  readonly thresholdPct?: number;
  readonly alpha?: number;
  readonly maxCvPct?: number;
  readonly maxErrorRate?: number;
  readonly forceCompare?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampFinite(value: number | undefined, fallback: number, min: number, max?: number): number {
  const num = value !== undefined && Number.isFinite(value) ? value : fallback;
  const lo = Math.max(min, num);
  return max !== undefined ? Math.min(max, lo) : lo;
}

function globToRegex(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function isExcluded(path: string, matchers: readonly RegExp[]): boolean {
  for (const matcher of matchers) {
    if (matcher.test(path)) return true;
  }
  return false;
}

function isStreamingContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const lower = contentType.toLowerCase();
  return lower.includes('text/event-stream') || lower.includes('application/x-ndjson');
}

interface DrainResult {
  readonly bytesRead: number;
  readonly truncated: boolean;
  readonly streaming: boolean;
  readonly error: boolean;
}

async function drainResponseBounded(
  res: Response,
  maxBytes: number,
  streamingPolicy: 'first-chunk' | 'skip' | 'error',
): Promise<DrainResult> {
  const streaming = isStreamingContentType(res.headers.get('content-type'));
  if (streaming && streamingPolicy === 'error') {
    if (res.body) {
      await res.body.cancel().catch(() => undefined);
    }
    return { bytesRead: 0, truncated: false, streaming: true, error: true };
  }
  const body = res.body;
  if (body === null) {
    return { bytesRead: 0, truncated: false, streaming, error: false };
  }
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  let bytesRead = 0;
  let truncated = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      if (chunk.byteLength > 0) {
        bytesRead += chunk.byteLength;
      }
      if (streaming && streamingPolicy === 'first-chunk') {
        await reader.cancel().catch(() => undefined);
        break;
      }
      if (bytesRead >= maxBytes) {
        truncated = bytesRead > maxBytes;
        bytesRead = Math.min(bytesRead, maxBytes);
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { bytesRead, truncated, streaming, error: false };
}

class TimedOutError extends Error {
  constructor() {
    super('Benchmark request timed out');
    this.name = 'TimedOutError';
  }
}

interface WorkerTimeoutSlot {
  active: boolean;
  deadlineMs: number;
  controller: AbortController | undefined;
  reject: ((err: unknown) => void) | undefined;
}

interface WindowWatchdog {
  readonly slots: readonly WorkerTimeoutSlot[];
  dispose(): void;
}

function createWindowWatchdog(
  workerCount: number,
  requestTimeoutMs: number,
  outerSignal: AbortSignal | undefined,
): WindowWatchdog {
  const slots: WorkerTimeoutSlot[] = [];
  for (let i = 0; i < workerCount; i++) {
    slots.push({ active: false, deadlineMs: 0, controller: undefined, reject: undefined });
  }

  const tickMs = Math.min(Math.max(5, Math.floor(requestTimeoutMs / 4)), 50);
  const interval = setInterval(() => {
    const now = performance.now();
    for (const slot of slots) {
      if (slot.active && now >= slot.deadlineMs) {
        const err = new TimedOutError();
        slot.active = false;
        const rej = slot.reject;
        slot.reject = undefined;
        if (slot.controller !== undefined && !slot.controller.signal.aborted) {
          slot.controller.abort(err);
        }
        if (rej !== undefined) rej(err);
      }
    }
  }, tickMs);
  const unrefInterval = (interval as unknown as { unref?: () => void }).unref;
  if (typeof unrefInterval === 'function') {
    unrefInterval.call(interval);
  }

  const onOuterAbort = () => {
    const reason: unknown = outerSignal?.reason ?? new Error('aborted');
    for (const slot of slots) {
      if (slot.active) {
        slot.active = false;
        const rej = slot.reject;
        slot.reject = undefined;
        if (slot.controller !== undefined && !slot.controller.signal.aborted) {
          slot.controller.abort(reason);
        }
        if (rej !== undefined) rej(reason);
      }
    }
  };
  if (outerSignal !== undefined) {
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }

  return {
    slots,
    dispose() {
      clearInterval(interval);
      if (outerSignal !== undefined) {
        outerSignal.removeEventListener('abort', onOuterAbort);
      }
    },
  };
}

async function executeSingleRequest(
  app: Application,
  target: {
    readonly method: string;
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly baseInit: RequestInit;
  },
  requestTimeoutMs: number,
  maxResponseBodyBytes: number,
  streamingPolicy: 'first-chunk' | 'skip' | 'error',
  outerSignal: AbortSignal | undefined,
  executor: BenchmarkOptions['requestExecutor'],
  slot: WorkerTimeoutSlot,
): Promise<{
  readonly latencyMs: number;
  readonly status: number;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  readonly errored: boolean;
  readonly bytesRead: number;
  readonly truncated: boolean;
  readonly streaming: boolean;
}> {
  if (outerSignal?.aborted) {
    return {
      latencyMs: 0,
      status: 0,
      timedOut: false,
      aborted: true,
      errored: false,
      bytesRead: 0,
      truncated: false,
      streaming: false,
    };
  }

  let controller: AbortController | undefined;
  if (executor !== undefined) {
    if (slot.controller === undefined || slot.controller.signal.aborted) {
      slot.controller = new AbortController();
    }
    controller = slot.controller;
  }

  const started = performance.now();
  slot.deadlineMs = started + requestTimeoutMs;
  slot.active = true;

  try {
    const { res, drained } = await new Promise<{ readonly res: Response; readonly drained: DrainResult }>(
      (resolve, reject) => {
        let settled = false;
        const settleResolve = (val: { readonly res: Response; readonly drained: DrainResult }) => {
          if (settled) return;
          settled = true;
          slot.active = false;
          slot.reject = undefined;
          resolve(val);
        };
        const settleReject = (err: unknown) => {
          if (settled) return;
          settled = true;
          slot.active = false;
          slot.reject = undefined;
          reject(err instanceof Error ? err : new Error('Benchmark request failed'));
        };
        slot.reject = settleReject;

        const reqPromise =
          executor !== undefined && controller !== undefined
            ? executor(target, controller.signal)
            : app.request(target.path, target.baseInit);
        reqPromise.then(
          (res) => {
            if (settled) {
              res.body?.cancel().catch(() => undefined);
              return;
            }
            drainResponseBounded(res, maxResponseBodyBytes, streamingPolicy).then(
              (drained) => {
                settleResolve({ res, drained });
              },
              settleReject,
            );
          },
          settleReject,
        );
      },
    );
    const latencyMs = Math.max(0, performance.now() - started);
    const status = res.status;
    const errored = status >= 400 || drained.error;
    return {
      latencyMs,
      status,
      timedOut: false,
      aborted: false,
      errored,
      bytesRead: drained.bytesRead,
      truncated: drained.truncated,
      streaming: drained.streaming,
    };
  } catch (err) {
    const latencyMs = Math.max(0, performance.now() - started);
    const timedOut =
      err instanceof TimedOutError || controller?.signal.reason instanceof TimedOutError;
    const aborted = !timedOut && outerSignal?.aborted === true;
    return {
      latencyMs,
      status: 0,
      timedOut,
      aborted,
      errored: !aborted,
      bytesRead: 0,
      truncated: false,
      streaming: false,
    };
  } finally {
    slot.active = false;
    slot.reject = undefined;
  }
}

function nextRand(state: { seed: number }): number {
  let x = state.seed | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.seed = x;
  return (x >>> 0) / 4_294_967_296;
}

function classifyConfidence(
  samplesCount: number,
  minRequestsPerSampleMet: boolean,
  totalRequests: number,
  cv: number,
  maxCvPct: number,
  processVarianceCaptured: boolean,
): BenchmarkConfidence {
  if (samplesCount < DEFAULT_SAMPLES || !minRequestsPerSampleMet || totalRequests === 0 || cv > maxCvPct) {
    return 'insufficient';
  }
  if (cv <= 5 && processVarianceCaptured) return 'high';
  if (cv <= 10) return 'moderate';
  return 'low';
}

function defaultEnvironment(
  mode: BenchmarkExecutionMode,
  config: BenchmarkReport['config'],
  memoryProbe: MemoryProbe | undefined,
  modelHashes: ModelHashes,
  override: BenchmarkOptions['environment'],
): BenchmarkEnvironment {
  const keyOverride = override?.comparabilityKey;
  const comparabilityKey: BenchmarkComparabilityKey = {
    executionMode: keyOverride?.executionMode ?? mode,
    runtime: keyOverride?.runtime ?? 'web',
    runtimeMajor: keyOverride?.runtimeMajor ?? '0',
    platform: keyOverride?.platform ?? 'portable',
    arch: keyOverride?.arch ?? 'portable',
    connections: keyOverride?.connections ?? config.connections,
    durationMs: keyOverride?.durationMs ?? config.durationMs,
    samples: keyOverride?.samples ?? config.samples,
    processRepetitions: keyOverride?.processRepetitions ?? config.processRepetitions,
  };
  return {
    comparabilityKey,
    runtimeVersion: override?.runtimeVersion ?? 'unknown',
    ...(override?.osRelease !== undefined ? { osRelease: override.osRelease } : {}),
    ...(override?.cpuModel !== undefined ? { cpuModel: override.cpuModel } : {}),
    ...(override?.cpuCount !== undefined ? { cpuCount: override.cpuCount } : {}),
    ...(override?.execArgv !== undefined ? { execArgv: override.execArgv } : {}),
    ...(override?.nodeEnv !== undefined ? { nodeEnv: override.nodeEnv } : {}),
    ...(override?.toolVersion !== undefined ? { toolVersion: override.toolVersion } : {}),
    ...(override?.frameworkVersion !== undefined ? { frameworkVersion: override.frameworkVersion } : {}),
    ...(memoryProbe !== undefined
      ? { memoryProbeName: memoryProbe.name }
      : override?.memoryProbeName !== undefined
        ? { memoryProbeName: override.memoryProbeName }
        : {}),
    ...(override?.wireTopology !== undefined ? { wireTopology: override.wireTopology } : {}),
    revision: {
      ...(override?.revision ?? {}),
      modelHashes: override?.revision?.modelHashes ?? modelHashes,
    },
  };
}

export async function benchmark(app: Application, opts: BenchmarkOptions = {}): Promise<BenchmarkReport> {
  const quickMode = opts.quickMode === true;
  const executionMode: BenchmarkExecutionMode = opts.executionMode ?? 'inproc-loaded';
  const durationMs = clampFinite(opts.durationMs, quickMode ? 150 : DEFAULT_DURATION_MS, 1);
  const warmupMs = clampFinite(opts.warmupMs, quickMode ? 50 : DEFAULT_WARMUP_MS, 0);
  const minWarmupRequests = clampFinite(opts.minWarmupRequests, quickMode ? 50 : DEFAULT_MIN_WARMUP_REQUESTS, 0);
  const samplesCount = Math.floor(clampFinite(opts.samples, DEFAULT_SAMPLES, 1));
  const minRequestsPerSample = Math.floor(clampFinite(opts.minRequestsPerSample, DEFAULT_MIN_REQUESTS_PER_SAMPLE, 1));
  const maxSampleDurationMs = clampFinite(opts.maxSampleDurationMs, DEFAULT_MAX_SAMPLE_DURATION_MS, durationMs);
  const connections = Math.floor(clampFinite(opts.connections, 1, 1, MAX_CONNECTIONS));
  const requestTimeoutMs = clampFinite(opts.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, 1);
  const maxResponseBodyBytes = Math.floor(clampFinite(opts.maxResponseBodyBytes, DEFAULT_MAX_RESPONSE_BODY_BYTES, 0));
  const streamingPolicy = opts.streamingPolicy ?? 'first-chunk';
  const maxTotalDurationMs = clampFinite(opts.maxTotalDurationMs, DEFAULT_MAX_TOTAL_DURATION_MS, 1);
  const maxRequestsPerSample = Math.floor(clampFinite(opts.maxRequestsPerSample, DEFAULT_MAX_REQUESTS_PER_SAMPLE, 1));
  const maxCvPct = clampFinite(opts.maxCvPct, DEFAULT_MAX_CV_PCT, 1);

  const model = buildApplicationModel(app);
  const excludeMatchers = (opts.exclude ?? []).map(globToRegex);

  const resolvedTargets: {
    readonly method: string;
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly baseInit: RequestInit;
    readonly autoDiscovered: boolean;
  }[] = [];

  if (opts.targets && opts.targets.length > 0) {
    for (const t of opts.targets) {
      if (isExcluded(t.path, excludeMatchers)) continue;
      const method = (t.method ?? 'GET').toUpperCase();
      let serializedBody: string | undefined;
      const headers = t.headers ? { ...t.headers } : undefined;
      if (t.body !== undefined && method !== 'GET' && method !== 'HEAD') {
        serializedBody = typeof t.body === 'string' ? t.body : JSON.stringify(t.body);
      }
      resolvedTargets.push({
        method,
        path: t.path,
        ...(headers !== undefined ? { headers } : {}),
        ...(serializedBody !== undefined ? { body: serializedBody } : {}),
        baseInit: {
          method,
          ...(headers !== undefined ? { headers } : {}),
          ...(serializedBody !== undefined ? { body: serializedBody } : {}),
          ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
        },
        autoDiscovered: false,
      });
    }
  } else {
    for (const r of model.routes) {
      if (r.method !== 'GET') continue;
      if (r.path.includes(':') || r.path.includes('*')) continue;
      if (isExcluded(r.path, excludeMatchers)) continue;
      resolvedTargets.push({
        method: 'GET',
        path: r.path,
        baseInit: {
          method: 'GET',
          ...(opts.signal !== undefined ? { signal: opts.signal } : {}),
        },
        autoDiscovered: true,
      });
    }
  }

  const benchmarkStart = performance.now();
  const routeResults: BenchmarkRouteResult[] = [];
  const reportWarnings: string[] = [];

  if (quickMode) {
    reportWarnings.push('Quick mode active: results are exploratory and ineligible for CI/release gates.');
  }

  for (const target of resolvedTargets) {
    if (opts.signal?.aborted) break;
    if (performance.now() - benchmarkStart >= maxTotalDurationMs) {
      reportWarnings.push(`Reached maxTotalDurationMs (${String(maxTotalDurationMs)}ms); remaining routes skipped.`);
      break;
    }

    const memBeforeWarmup = opts.memoryProbe?.sample();
    const warmupStatuses = new Set<number>();
    const warmupFlags = { streamingSkip: false, stop: false };
    const warmupStart = performance.now();
    let warmupDispatched = 0;
    let warmupCompleted = 0;

    if (warmupMs > 0 || minWarmupRequests > 0) {
      const warmupWorkers = Math.max(1, Math.min(connections, Math.max(1, minWarmupRequests > 0 ? Math.min(connections, maxRequestsPerSample) : connections)));
      const warmupWatchdog = createWindowWatchdog(warmupWorkers, requestTimeoutMs, opts.signal);
      const runWarmupWorker = async (workerIdx: number): Promise<void> => {
        const slot = warmupWatchdog.slots[workerIdx]!;
        while (!warmupFlags.stop && !opts.signal?.aborted) {
          const now = performance.now();
          if (now - benchmarkStart >= maxTotalDurationMs) {
            warmupFlags.stop = true;
            break;
          }
          if (now - warmupStart >= maxSampleDurationMs) {
            warmupFlags.stop = true;
            break;
          }
          if (warmupDispatched >= minWarmupRequests && now - warmupStart >= warmupMs) {
            warmupFlags.stop = true;
            break;
          }
          if (warmupDispatched >= maxRequestsPerSample) {
            warmupFlags.stop = true;
            break;
          }
          warmupDispatched++;
          const outcome = await executeSingleRequest(
            app,
            target,
            requestTimeoutMs,
            maxResponseBodyBytes,
            streamingPolicy,
            opts.signal,
            opts.requestExecutor,
            slot,
          );
          if (outcome.aborted) {
            warmupFlags.stop = true;
            break;
          }
          warmupCompleted++;
          warmupStatuses.add(outcome.status);
          if (outcome.streaming && streamingPolicy === 'skip') {
            warmupFlags.streamingSkip = true;
            warmupFlags.stop = true;
            break;
          }
          if (outcome.timedOut) {
            warmupFlags.stop = true;
            break;
          }
        }
      };

      try {
        if (warmupWorkers === 1) {
          await runWarmupWorker(0);
        } else {
          const fibers: Promise<void>[] = [];
          for (let w = 0; w < warmupWorkers; w++) fibers.push(runWarmupWorker(w));
          await Promise.all(fibers);
        }
      } finally {
        warmupWatchdog.dispose();
      }
    }

    if (warmupFlags.streamingSkip) {
      reportWarnings.push(`Skipped streaming route ${target.method} ${target.path} under streamingPolicy='skip'.`);
      continue;
    }

    const memAfterWarmup = opts.memoryProbe?.sample();
    const sampleWindows: BenchmarkSampleWindow[] = [];
    const allLatencies: number[] = [];
    let totalObservations = 0;
    let reservoirCapped = false;
    const rng = { seed: 0x9e3779b9 };
    const totalStatusCodes: Record<string, number> = {};
    let totalRequests = 0;
    let totalErrors = 0;
    let totalTimeouts = 0;
    let truncatedResponses = 0;
    const routeFlags = { streamingRoute: false };
    let minRequestsPerSampleMet = true;
    let routePeakInFlight = 0;

    for (let s = 0; s < samplesCount; s++) {
      if (opts.signal?.aborted) break;
      if (performance.now() - benchmarkStart >= maxTotalDurationMs) break;

      const sampleLatencies: number[] = [];
      let sampleDispatched = 0;
      let sampleObs = 0;
      const sampleStatusCodes: Record<string, number> = {};
      let sampleErrors = 0;
      let sampleTimeouts = 0;
      let sampleBytes = 0;
      let inFlight = 0;
      let samplePeakInFlight = 0;
      let sampleStop = false;
      const sampleStart = performance.now();

      const workerCount = Math.max(1, Math.min(connections, maxRequestsPerSample));
      const sampleWatchdog = createWindowWatchdog(workerCount, requestTimeoutMs, opts.signal);
      const runSampleWorker = async (workerIdx: number): Promise<void> => {
        const slot = sampleWatchdog.slots[workerIdx]!;
        while (!sampleStop && !opts.signal?.aborted) {
          const now = performance.now();
          if (now - benchmarkStart >= maxTotalDurationMs) {
            sampleStop = true;
            break;
          }
          const elapsed = now - sampleStart;
          if (elapsed >= maxSampleDurationMs) {
            sampleStop = true;
            break;
          }
          if (elapsed >= durationMs && sampleDispatched >= minRequestsPerSample) {
            sampleStop = true;
            break;
          }
          if (sampleDispatched >= maxRequestsPerSample) {
            sampleStop = true;
            break;
          }
          sampleDispatched++;
          inFlight++;
          if (inFlight > samplePeakInFlight) samplePeakInFlight = inFlight;

          let outcome: Awaited<ReturnType<typeof executeSingleRequest>>;
          try {
            outcome = await executeSingleRequest(
              app,
              target,
              requestTimeoutMs,
              maxResponseBodyBytes,
              streamingPolicy,
              opts.signal,
              opts.requestExecutor,
              slot,
            );
          } finally {
            inFlight--;
          }

          if (outcome.aborted) {
            sampleStop = true;
            break;
          }

          sampleObs++;
          totalObservations++;
          sampleBytes += outcome.bytesRead;
          if (outcome.truncated) truncatedResponses++;
          if (outcome.streaming) routeFlags.streamingRoute = true;
          if (outcome.timedOut) sampleTimeouts++;
          if (outcome.errored) sampleErrors++;

          const codeKey = String(outcome.status);
          sampleStatusCodes[codeKey] = (sampleStatusCodes[codeKey] ?? 0) + 1;
          totalStatusCodes[codeKey] = (totalStatusCodes[codeKey] ?? 0) + 1;

          if (sampleLatencies.length < DEFAULT_LATENCY_RESERVOIR_CAP) {
            sampleLatencies.push(outcome.latencyMs);
          } else {
            reservoirCapped = true;
            const idx = Math.floor(nextRand(rng) * sampleObs);
            if (idx < DEFAULT_LATENCY_RESERVOIR_CAP) {
              sampleLatencies[idx] = outcome.latencyMs;
            }
          }
          if (allLatencies.length < DEFAULT_LATENCY_RESERVOIR_CAP) {
            allLatencies.push(outcome.latencyMs);
          } else {
            reservoirCapped = true;
            const idx = Math.floor(nextRand(rng) * totalObservations);
            if (idx < DEFAULT_LATENCY_RESERVOIR_CAP) {
              allLatencies[idx] = outcome.latencyMs;
            }
          }
          if (outcome.timedOut && performance.now() - sampleStart >= durationMs) {
            sampleStop = true;
            break;
          }
        }
      };

      try {
        if (workerCount === 1) {
          await runSampleWorker(0);
        } else {
          const fibers: Promise<void>[] = [];
          for (let w = 0; w < workerCount; w++) fibers.push(runSampleWorker(w));
          await Promise.all(fibers);
        }
      } finally {
        sampleWatchdog.dispose();
      }

      if (samplePeakInFlight > routePeakInFlight) routePeakInFlight = samplePeakInFlight;
      const actualDurationMs = Math.max(0.001, performance.now() - sampleStart);
      if (sampleObs < minRequestsPerSample) minRequestsPerSampleMet = false;
      const rps = sampleObs / (actualDurationMs / 1000);
      totalRequests += sampleObs;
      totalErrors += sampleErrors;
      totalTimeouts += sampleTimeouts;

      sampleWindows.push({
        index: s,
        durationMs: actualDurationMs,
        requests: sampleObs,
        rps,
        errors: sampleErrors,
        timeouts: sampleTimeouts,
        bytesRead: sampleBytes,
        maxInFlight: samplePeakInFlight,
        statusCodes: sampleStatusCodes,
        latency: computeLatencyPercentiles(sampleLatencies),
      });
    }

    const memAfter = opts.memoryProbe?.sample();
    const memory: BenchmarkMemoryStats | undefined =
      memAfterWarmup !== undefined && memAfter !== undefined
        ? {
            boundary: 'steady-state-post-warmup',
            heapDeltaBytes: memAfter.heapUsedBytes - memAfterWarmup.heapUsedBytes,
            ...(memAfterWarmup.rssBytes !== undefined && memAfter.rssBytes !== undefined
              ? { rssDeltaBytes: memAfter.rssBytes - memAfterWarmup.rssBytes }
              : {}),
            ...(memBeforeWarmup !== undefined
              ? {
                  warmupHeapDeltaBytes: memAfterWarmup.heapUsedBytes - memBeforeWarmup.heapUsedBytes,
                  ...(memBeforeWarmup.rssBytes !== undefined && memAfterWarmup.rssBytes !== undefined
                    ? { warmupRssDeltaBytes: memAfterWarmup.rssBytes - memBeforeWarmup.rssBytes }
                    : {}),
                }
              : {}),
            note: MEMORY_NOTE,
          }
        : undefined;

    const rawRps = sampleWindows.map((w) => w.rps);
    const outlierFlags = detectTukeyOutliers(rawRps);
    const annotatedSamples = sampleWindows.map((w, idx) =>
      outlierFlags[idx] === true ? { ...w, outlier: true } : w,
    );
    const nonOutlierRps = rawRps.filter((_v, idx) => outlierFlags[idx] !== true);
    const outliersFlagged = outlierFlags.filter(Boolean).length;
    const filteredStats: BenchmarkFilteredStats = {
      policy: 'tukey-iqr-1.5',
      rps: median(nonOutlierRps.length >= 1 ? nonOutlierRps : rawRps),
      meanRps: mean(nonOutlierRps.length >= 1 ? nonOutlierRps : rawRps),
      stddevRps: stddev(nonOutlierRps.length >= 1 ? nonOutlierRps : rawRps),
      cvPct: cvPct(nonOutlierRps.length >= 1 ? nonOutlierRps : rawRps),
      samplesKept: nonOutlierRps.length,
      outliersExcluded: outliersFlagged,
    };

    const rpsMedian = median(rawRps);
    const rpsMean = mean(rawRps);
    const rpsStddev = stddev(rawRps);
    const withinCv = cvPct(rawRps);
    const latency = computeLatencyPercentiles(allLatencies);
    const latencyQuality = {
      ...computeLatencyQuality(totalObservations, reservoirCapped, latency.p99Ms),
      totalObservations,
      aggregation: 'single-run' as const,
    };

    const routeWarnings: string[] = [];
    if (outliersFlagged > 0) {
      routeWarnings.push(
        `Flagged ${String(outliersFlagged)} Tukey IQR outlier sample window(s); primary metrics and CV preserve all raw observations (see filtered diagnostics).`,
      );
    }
    if (routeFlags.streamingRoute && target.autoDiscovered) {
      routeWarnings.push('Auto-discovered streaming route cancelled after first chunk; exclude from standard RPS claims unless explicitly targeted.');
    }
    if (totalErrors > 0) {
      routeWarnings.push(`Observed ${String(totalErrors)} error responses (4xx/5xx/timeouts).`);
    }
    const measuredCodes = new Set(Object.keys(totalStatusCodes).map(Number));
    if (
      target.autoDiscovered &&
      warmupCompleted > 0 &&
      warmupStatuses.size > 0 &&
      measuredCodes.size > 0 &&
      ![...warmupStatuses].every((c) => measuredCodes.has(c))
    ) {
      routeWarnings.push('Status codes changed between warmup and measured windows; route may have side effects.');
    }
    if (withinCv > maxCvPct) {
      routeWarnings.push(`Within-process CV (${withinCv.toFixed(1)}%) exceeded maxCvPct (${String(maxCvPct)}%).`);
    }
    if (!minRequestsPerSampleMet) {
      routeWarnings.push(`One or more sample windows had fewer than ${String(minRequestsPerSample)} requests.`);
    }
    routeWarnings.push('Single-process run: between-process variance not captured (releaseGateEligible: false).');

    const confidence = classifyConfidence(
      annotatedSamples.length,
      minRequestsPerSampleMet,
      totalRequests,
      withinCv,
      maxCvPct,
      false,
    );

    const processRun: ProcessRunRecord = {
      runIndex: 0,
      medianRps: rpsMedian,
      meanRps: rpsMean,
      withinProcessCvPct: withinCv,
      totalRequests,
      errors: totalErrors,
      timeouts: totalTimeouts,
      samples: annotatedSamples,
      filtered: filteredStats,
      ...(memory !== undefined ? { memory } : {}),
    };

    const quality: BenchmarkRouteQuality = {
      samples: annotatedSamples.length,
      processRepetitions: 1,
      minRequestsPerSampleMet,
      withinProcessCvPct: withinCv,
      cvPct: withinCv,
      outliersDropped: 0,
      outliersFlagged,
      processVarianceCaptured: false,
      quickMode,
      releaseGateEligible: false,
      confidence,
      warnings: routeWarnings,
    };

    routeResults.push({
      method: target.method,
      path: target.path,
      rps: rpsMedian,
      meanRps: rpsMean,
      stddevRps: rpsStddev,
      filtered: filteredStats,
      maxInFlight: routePeakInFlight,
      totalRequests,
      errors: totalErrors,
      errorRate: totalRequests > 0 ? totalErrors / totalRequests : 0,
      timeouts: totalTimeouts,
      truncatedResponses,
      streaming: routeFlags.streamingRoute,
      statusCodes: totalStatusCodes,
      latency,
      latencyQuality,
      quality,
      samples: annotatedSamples,
      processRuns: [processRun],
      ...(memory !== undefined ? { memory } : {}),
    });
  }

  const config: BenchmarkReport['config'] = {
    durationMs,
    warmupMs,
    minWarmupRequests,
    samples: samplesCount,
    minRequestsPerSample,
    maxSampleDurationMs,
    processRepetitions: 1,
    connections,
    requestTimeoutMs,
    maxResponseBodyBytes,
    streamingPolicy,
    maxTotalDurationMs,
    maxRequestsPerSample,
    maxCvPct,
  };

  let sumReqs = 0;
  let sumErrs = 0;
  let sumTimeouts = 0;
  for (const r of routeResults) {
    sumReqs += r.totalRequests;
    sumErrs += r.errors;
    sumTimeouts += r.timeouts;
  }

  return {
    schema: 'nextrush.benchmark.v1',
    capturedAt: new Date().toISOString(),
    executionMode,
    quickMode,
    releaseGateEligible: false,
    environment: defaultEnvironment(executionMode, config, opts.memoryProbe, model.hashes, opts.environment),
    config,
    routes: routeResults,
    summary: {
      routesCount: routeResults.length,
      totalRequests: sumReqs,
      totalErrors: sumErrs,
      totalTimeouts: sumTimeouts,
      releaseGateEligible: false,
      warnings: reportWarnings,
    },
  };
}

export function aggregateProcessRuns(
  runs: readonly BenchmarkReport[],
  opts: AggregateProcessRunsOptions = {},
): BenchmarkReport {
  if (runs.length === 0) {
    throw new NextRushError('aggregateProcessRuns requires at least one BenchmarkReport', {
      code: 'NR_BENCH_INVALID_BASELINE',
      status: 400,
    });
  }
  const first = runs[0]!;
  const quickMode = opts.quickMode ?? runs.some((r) => r.quickMode);
  const maxCvPct = Math.max(0.01, opts.maxCvPct ?? first.config.maxCvPct);

  if (runs.length === 1) {
    if (opts.quickMode === undefined && opts.maxCvPct === undefined) {
      return first;
    }
    const updatedRoutes = first.routes.map((route) => {
      const confidence = classifyConfidence(
        route.quality.samples,
        route.quality.minRequestsPerSampleMet,
        route.totalRequests,
        route.quality.cvPct,
        maxCvPct,
        route.quality.processVarianceCaptured,
      );
      const releaseGateEligible = !quickMode && route.quality.processVarianceCaptured && confidence !== 'insufficient';
      const warnings = [...route.quality.warnings];
      if (quickMode && !warnings.some((w) => w.includes('Quick mode'))) {
        warnings.push('Quick mode active: ineligible for release gates.');
      }
      return {
        ...route,
        quality: {
          ...route.quality,
          quickMode,
          releaseGateEligible,
          confidence,
          warnings,
        },
      };
    });
    const allEligible =
      !quickMode &&
      first.config.processRepetitions >= 3 &&
      updatedRoutes.length > 0 &&
      updatedRoutes.every((r) => r.quality.releaseGateEligible);
    return {
      ...first,
      quickMode,
      releaseGateEligible: allEligible,
      config: { ...first.config, maxCvPct },
      routes: updatedRoutes,
      summary: { ...first.summary, releaseGateEligible: allEligible },
    };
  }

  const processRepetitions = runs.length;
  const routeKeys: string[] = [];
  const routeKeySet = new Set<string>();
  for (const run of runs) {
    for (const route of run.routes) {
      const key = `${route.method} ${route.path}`;
      if (!routeKeySet.has(key)) {
        routeKeySet.add(key);
        routeKeys.push(key);
      }
    }
  }

  const aggregatedRoutes: BenchmarkRouteResult[] = [];
  for (const key of routeKeys) {
    const entries: BenchmarkRouteResult[] = [];
    for (const run of runs) {
      const found = run.routes.find((r) => `${r.method} ${r.path}` === key);
      if (found !== undefined) entries.push(found);
    }
    const base = entries[0]!;
    const processRunRecords: ProcessRunRecord[] = entries.map((entry, idx) => ({
      runIndex: idx,
      medianRps: entry.rps,
      meanRps: entry.meanRps,
      withinProcessCvPct: entry.quality.withinProcessCvPct,
      totalRequests: entry.totalRequests,
      errors: entry.errors,
      timeouts: entry.timeouts,
      samples: entry.samples,
      ...(entry.filtered !== undefined ? { filtered: entry.filtered } : {}),
      ...(entry.memory !== undefined ? { memory: entry.memory } : {}),
    }));

    const runMedians = processRunRecords.map((r) => r.medianRps);
    const overallRps = median(runMedians);
    const overallMeanRps = mean(runMedians);
    const overallStddevRps = stddev(runMedians);
    const betweenCv = cvPct(runMedians);
    const withinCv = mean(processRunRecords.map((r) => r.withinProcessCvPct));
    const combinedCv = Math.max(betweenCv, withinCv);

    const statusCodes: Record<string, number> = {};
    let totalRequests = 0;
    let totalErrors = 0;
    let totalTimeouts = 0;
    let truncatedResponses = 0;
    let totalObservations = 0;
    let minPerRunObservations = Number.POSITIVE_INFINITY;
    let reservoirCapped = false;
    let streaming = false;
    let minRequestsPerSampleMet = true;
    let outliersDropped = 0;
    let outliersFlagged = 0;
    let maxInFlight = 0;
    const minMsList: number[] = [];
    const p50List: number[] = [];
    const p75List: number[] = [];
    const p95List: number[] = [];
    const p99List: number[] = [];
    const maxMsList: number[] = [];
    const meanMsList: number[] = [];

    for (const entry of entries) {
      totalRequests += entry.totalRequests;
      totalErrors += entry.errors;
      totalTimeouts += entry.timeouts;
      truncatedResponses += entry.truncatedResponses;
      const runObs = entry.latencyQuality.observations;
      totalObservations += entry.latencyQuality.totalObservations ?? runObs;
      if (runObs < minPerRunObservations) minPerRunObservations = runObs;
      if (entry.latencyQuality.reservoirCapped) reservoirCapped = true;
      if (entry.streaming) streaming = true;
      if (!entry.quality.minRequestsPerSampleMet) minRequestsPerSampleMet = false;
      outliersDropped += entry.quality.outliersDropped;
      outliersFlagged += entry.quality.outliersFlagged ?? entry.quality.outliersDropped;
      if (entry.maxInFlight !== undefined && entry.maxInFlight > maxInFlight) {
        maxInFlight = entry.maxInFlight;
      }
      minMsList.push(entry.latency.minMs);
      p50List.push(entry.latency.p50Ms);
      p75List.push(entry.latency.p75Ms);
      p95List.push(entry.latency.p95Ms);
      p99List.push(entry.latency.p99Ms);
      maxMsList.push(entry.latency.maxMs);
      meanMsList.push(entry.latency.meanMs);
      for (const [code, count] of Object.entries(entry.statusCodes)) {
        statusCodes[code] = (statusCodes[code] ?? 0) + count;
      }
    }

    const effectivePerRunObs = Number.isFinite(minPerRunObservations) ? minPerRunObservations : 0;
    const latency = {
      minMs: Math.min(...minMsList),
      p50Ms: median(p50List),
      p75Ms: median(p75List),
      p95Ms: median(p95List),
      p99Ms: median(p99List),
      maxMs: Math.max(...maxMsList),
      meanMs: mean(meanMsList),
    };
    const latencyQuality = {
      ...computeLatencyQuality(effectivePerRunObs, reservoirCapped, latency.p99Ms),
      totalObservations,
      aggregation: 'median-of-runs' as const,
    };
    const processVarianceCaptured = processRunRecords.length >= 3;
    const minSamplesPerRun = Math.min(...entries.map((e) => e.quality.samples));
    const confidence = classifyConfidence(
      minSamplesPerRun,
      minRequestsPerSampleMet,
      totalRequests,
      combinedCv,
      maxCvPct,
      processVarianceCaptured,
    );
    const releaseGateEligible = !quickMode && processVarianceCaptured && confidence !== 'insufficient';
    const warnings: string[] = [];
    if (quickMode) warnings.push('Quick mode active: ineligible for release gates.');
    if (entries.length < processRepetitions) {
      warnings.push(
        `Route was present in only ${String(entries.length)} of ${String(processRepetitions)} process runs.`,
      );
    }
    if (!processVarianceCaptured) warnings.push('Fewer than 3 independent process runs; between-process variance not fully captured.');
    if (betweenCv > maxCvPct) warnings.push(`Between-process CV (${betweenCv.toFixed(1)}%) exceeded maxCvPct (${String(maxCvPct)}%).`);
    if (outliersFlagged > 0) {
      warnings.push(`Flagged ${String(outliersFlagged)} Tukey IQR outlier sample window(s) across process runs; raw observations preserved.`);
    }

    const memEntries = entries.map((e) => e.memory).filter((m): m is NonNullable<BenchmarkRouteResult['memory']> => m !== undefined);
    const memory: BenchmarkMemoryStats | undefined =
      memEntries.length > 0
        ? {
            boundary: 'steady-state-post-warmup',
            heapDeltaBytes: Math.round(median(memEntries.map((m) => m.heapDeltaBytes))),
            ...(memEntries.every((m) => m.rssDeltaBytes !== undefined)
              ? { rssDeltaBytes: Math.round(median(memEntries.map((m) => m.rssDeltaBytes ?? 0))) }
              : {}),
            ...(memEntries.every((m) => m.warmupHeapDeltaBytes !== undefined)
              ? { warmupHeapDeltaBytes: Math.round(median(memEntries.map((m) => m.warmupHeapDeltaBytes ?? 0))) }
              : {}),
            ...(memEntries.every((m) => m.warmupRssDeltaBytes !== undefined)
              ? { warmupRssDeltaBytes: Math.round(median(memEntries.map((m) => m.warmupRssDeltaBytes ?? 0))) }
              : {}),
            note: MEMORY_NOTE,
          }
        : undefined;

    aggregatedRoutes.push({
      method: base.method,
      path: base.path,
      rps: overallRps,
      meanRps: overallMeanRps,
      stddevRps: overallStddevRps,
      ...(maxInFlight > 0 ? { maxInFlight } : {}),
      totalRequests,
      errors: totalErrors,
      errorRate: totalRequests > 0 ? totalErrors / totalRequests : 0,
      timeouts: totalTimeouts,
      truncatedResponses,
      streaming,
      statusCodes,
      latency,
      latencyQuality,
      quality: {
        samples: minSamplesPerRun,
        processRepetitions: processRunRecords.length,
        minRequestsPerSampleMet,
        withinProcessCvPct: withinCv,
        betweenProcessCvPct: betweenCv,
        cvPct: combinedCv,
        outliersDropped,
        outliersFlagged,
        processVarianceCaptured,
        quickMode,
        releaseGateEligible,
        confidence,
        warnings,
      },
      samples: base.samples,
      processRuns: processRunRecords,
      ...(memory !== undefined ? { memory } : {}),
    });
  }

  const allReleaseEligible =
    !quickMode &&
    processRepetitions >= 3 &&
    aggregatedRoutes.length > 0 &&
    aggregatedRoutes.every((r) => r.quality.releaseGateEligible);

  const reportWarnings = new Set<string>(first.summary.warnings);
  if (allReleaseEligible) {
    reportWarnings.delete('Single-process run: between-process variance not captured (releaseGateEligible: false).');
  }

  let totalRequests = 0;
  let totalErrors = 0;
  let totalTimeouts = 0;
  for (const r of aggregatedRoutes) {
    totalRequests += r.totalRequests;
    totalErrors += r.errors;
    totalTimeouts += r.timeouts;
  }

  return {
    ...first,
    capturedAt: new Date().toISOString(),
    quickMode,
    releaseGateEligible: allReleaseEligible,
    environment: {
      ...first.environment,
      comparabilityKey: {
        ...first.environment.comparabilityKey,
        processRepetitions,
      },
    },
    config: {
      ...first.config,
      processRepetitions,
      maxCvPct,
    },
    routes: aggregatedRoutes,
    summary: {
      routesCount: aggregatedRoutes.length,
      totalRequests,
      totalErrors,
      totalTimeouts,
      releaseGateEligible: allReleaseEligible,
      warnings: [...reportWarnings],
    },
  };
}

function invalidBaseline(reason: string): never {
  throw new NextRushError(`Invalid benchmark baseline: ${reason}`, {
    code: 'NR_BENCH_INVALID_BASELINE',
    status: 400,
    fix: 'Re-generate the baseline with `nextrush benchmark --save baseline.json`.',
  });
}

function validateLatencyObject(lat: unknown, label: string): void {
  if (!isRecord(lat)) invalidBaseline(`${label} must be an object`);
  const keys = ['minMs', 'p50Ms', 'p75Ms', 'p95Ms', 'p99Ms', 'maxMs', 'meanMs'] as const;
  for (const k of keys) {
    if (!isFiniteNonNegative(lat[k])) {
      invalidBaseline(`${label}.${k} must be a finite non-negative number`);
    }
  }
  const eps = 1e-9;
  const minMs = lat.minMs as number;
  const p50Ms = lat.p50Ms as number;
  const p75Ms = lat.p75Ms as number;
  const p95Ms = lat.p95Ms as number;
  const p99Ms = lat.p99Ms as number;
  const maxMs = lat.maxMs as number;
  if (
    minMs > p50Ms + eps ||
    p50Ms > p75Ms + eps ||
    p75Ms > p95Ms + eps ||
    p95Ms > p99Ms + eps ||
    p99Ms > maxMs + eps
  ) {
    invalidBaseline(`${label} quantiles must be monotonically non-decreasing (min <= p50 <= p75 <= p95 <= p99 <= max)`);
  }
}

function validateStatusCodes(sc: unknown, label: string): void {
  if (!isRecord(sc) || Array.isArray(sc)) {
    invalidBaseline(`${label} must be an object mapping status codes to counts`);
  }
  for (const [k, v] of Object.entries(sc)) {
    if (!isFiniteNonNegative(v)) {
      invalidBaseline(`${label}["${k}"] must be a finite non-negative count`);
    }
  }
}

function validateSampleWindow(w: unknown, label: string): void {
  if (!isRecord(w)) invalidBaseline(`${label} must be an object`);
  if (!isFiniteNonNegative(w.durationMs) || !isFiniteNonNegative(w.requests) || !isFiniteNonNegative(w.rps)) {
    invalidBaseline(`${label} contains non-finite or negative metrics`);
  }
  if (!isFiniteNonNegative(w.errors) || !isFiniteNonNegative(w.timeouts)) {
    invalidBaseline(`${label} contains invalid error/timeout counts`);
  }
  if (w.latency !== undefined) {
    validateLatencyObject(w.latency, `${label}.latency`);
  }
  if (w.statusCodes !== undefined) {
    validateStatusCodes(w.statusCodes, `${label}.statusCodes`);
  }
}

function validateRouteResult(r: unknown, index: number): void {
  if (!isRecord(r)) invalidBaseline(`routes[${String(index)}] must be an object`);
  if (typeof r.method !== 'string' || typeof r.path !== 'string') {
    invalidBaseline(`routes[${String(index)}] missing method or path`);
  }
  if (
    !isFiniteNonNegative(r.rps) ||
    !isFiniteNonNegative(r.meanRps) ||
    !isFiniteNonNegative(r.totalRequests) ||
    (r.stddevRps !== undefined && !isFiniteNonNegative(r.stddevRps))
  ) {
    invalidBaseline(`routes[${String(index)}] contains non-finite RPS or request totals`);
  }
  if (!isFiniteNonNegative(r.errors) || !isFiniteNonNegative(r.errorRate) || r.errorRate > 1 || !isFiniteNonNegative(r.timeouts)) {
    invalidBaseline(`routes[${String(index)}] contains invalid error metrics`);
  }
  validateStatusCodes(r.statusCodes, `routes[${String(index)}].statusCodes`);
  validateLatencyObject(r.latency, `routes[${String(index)}].latency`);
  if (
    !isRecord(r.latencyQuality) ||
    !isRecord(r.latencyQuality.reliable) ||
    !isFiniteNonNegative(r.latencyQuality.observations) ||
    r.latencyQuality.observations > r.totalRequests ||
    typeof r.latencyQuality.reliable.p50 !== 'boolean' ||
    typeof r.latencyQuality.reliable.p75 !== 'boolean' ||
    typeof r.latencyQuality.reliable.p95 !== 'boolean' ||
    typeof r.latencyQuality.reliable.p99 !== 'boolean'
  ) {
    invalidBaseline(`routes[${String(index)}] missing valid latencyQuality`);
  }
  if (
    !isRecord(r.quality) ||
    !isFiniteNonNegative(r.quality.samples) ||
    !isFiniteNonNegative(r.quality.cvPct) ||
    (r.quality.withinProcessCvPct !== undefined && !isFiniteNonNegative(r.quality.withinProcessCvPct)) ||
    (r.quality.betweenProcessCvPct !== undefined && !isFiniteNonNegative(r.quality.betweenProcessCvPct)) ||
    (r.quality.confidence !== undefined && (typeof r.quality.confidence !== 'string' || !VALID_CONFIDENCE.has(r.quality.confidence)))
  ) {
    invalidBaseline(`routes[${String(index)}] missing valid quality metadata`);
  }
  if (!Array.isArray(r.samples)) invalidBaseline(`routes[${String(index)}].samples must be an array`);
  for (let i = 0; i < r.samples.length; i++) {
    validateSampleWindow(r.samples[i], `routes[${String(index)}].samples[${String(i)}]`);
  }
  if (!Array.isArray(r.processRuns) || r.processRuns.length === 0) {
    invalidBaseline(`routes[${String(index)}].processRuns must be a non-empty array`);
  }
  const processRuns: readonly unknown[] = r.processRuns;
  for (let i = 0; i < processRuns.length; i++) {
    const run = processRuns[i];
    if (
      !isRecord(run) ||
      (run.runIndex !== undefined && !isFiniteNonNegative(run.runIndex)) ||
      !isFiniteNonNegative(run.medianRps) ||
      (run.meanRps !== undefined && !isFiniteNonNegative(run.meanRps)) ||
      (run.withinProcessCvPct !== undefined && !isFiniteNonNegative(run.withinProcessCvPct)) ||
      (run.totalRequests !== undefined && !isFiniteNonNegative(run.totalRequests)) ||
      (run.errors !== undefined && !isFiniteNonNegative(run.errors)) ||
      (run.timeouts !== undefined && !isFiniteNonNegative(run.timeouts)) ||
      !Array.isArray(run.samples)
    ) {
      invalidBaseline(`routes[${String(index)}].processRuns[${String(i)}] is malformed`);
    }
    const runSamples: readonly unknown[] = run.samples;
    for (let j = 0; j < runSamples.length; j++) {
      validateSampleWindow(runSamples[j], `routes[${String(index)}].processRuns[${String(i)}].samples[${String(j)}]`);
    }
  }
}

export function validateBenchmarkReport(input: unknown): BenchmarkReport {
  if (!isRecord(input)) invalidBaseline('report must be a JSON object');
  if (input.schema !== 'nextrush.benchmark.v1') {
    invalidBaseline(`expected schema "nextrush.benchmark.v1", received "${String(input.schema)}"`);
  }
  if (
    input.executionMode !== 'inproc-loaded' &&
    input.executionMode !== 'inproc-fresh-process' &&
    input.executionMode !== 'wire-loopback'
  ) {
    invalidBaseline(`unsupported executionMode "${String(input.executionMode)}"`);
  }
  if (!isRecord(input.environment) || !isRecord(input.environment.comparabilityKey)) {
    invalidBaseline('missing environment.comparabilityKey');
  }
  if (!isRecord(input.config)) {
    invalidBaseline('missing config object');
  }
  if (
    input.config.connections !== undefined &&
    (!isFiniteNonNegative(input.config.connections) || input.config.connections < 1)
  ) {
    invalidBaseline('config.connections must be >= 1');
  }
  if (input.config.durationMs !== undefined && (!isFiniteNonNegative(input.config.durationMs) || input.config.durationMs < 1)) {
    invalidBaseline('config.durationMs must be >= 1');
  }
  if (input.config.samples !== undefined && (!isFiniteNonNegative(input.config.samples) || input.config.samples < 1)) {
    invalidBaseline('config.samples must be >= 1');
  }
  const key = input.environment.comparabilityKey;
  if (
    typeof key.executionMode !== 'string' ||
    typeof key.runtime !== 'string' ||
    typeof key.runtimeMajor !== 'string' ||
    typeof key.platform !== 'string' ||
    typeof key.arch !== 'string' ||
    !isFiniteNonNegative(key.connections) ||
    !isFiniteNonNegative(key.durationMs) ||
    !isFiniteNonNegative(key.samples) ||
    !isFiniteNonNegative(key.processRepetitions)
  ) {
    invalidBaseline('incomplete environment.comparabilityKey fields');
  }
  if (input.quickMode !== undefined && typeof input.quickMode !== 'boolean') {
    invalidBaseline('quickMode must be a boolean');
  }
  if (input.releaseGateEligible !== undefined && typeof input.releaseGateEligible !== 'boolean') {
    invalidBaseline('releaseGateEligible must be a boolean');
  }
  if (!Array.isArray(input.routes)) invalidBaseline('routes must be an array');
  const seenRouteKeys = new Set<string>();
  for (let i = 0; i < input.routes.length; i++) {
    validateRouteResult(input.routes[i], i);
    const routeRec = input.routes[i] as Record<string, unknown>;
    const key = `${String(routeRec.method)} ${String(routeRec.path)}`;
    if (seenRouteKeys.has(key)) {
      invalidBaseline(`duplicate route entry "${key}"`);
    }
    seenRouteKeys.add(key);
  }
  return input as unknown as BenchmarkReport;
}

function checkComparability(
  before: BenchmarkReport,
  after: BenchmarkReport,
): { readonly mismatches: string[]; readonly warnings: string[] } {
  const mismatches: string[] = [];
  const warnings: string[] = [];
  const a = before.environment.comparabilityKey;
  const b = after.environment.comparabilityKey;
  const requiredFields: (keyof BenchmarkComparabilityKey)[] = [
    'executionMode',
    'runtime',
    'runtimeMajor',
    'platform',
    'arch',
    'connections',
    'durationMs',
    'samples',
    'processRepetitions',
  ];
  for (const field of requiredFields) {
    if (a[field] !== b[field]) {
      mismatches.push(`${field}: baseline=${String(a[field])} vs current=${String(b[field])}`);
    }
  }
  if (before.environment.cpuModel !== after.environment.cpuModel) {
    warnings.push(`CPU model differs: ${String(before.environment.cpuModel)} vs ${String(after.environment.cpuModel)}`);
  }
  if (before.environment.cpuCount !== after.environment.cpuCount) {
    warnings.push(`CPU count differs: ${String(before.environment.cpuCount)} vs ${String(after.environment.cpuCount)}`);
  }
  if (before.environment.osRelease !== after.environment.osRelease) {
    warnings.push(`OS release differs: ${String(before.environment.osRelease)} vs ${String(after.environment.osRelease)}`);
  }
  if (before.environment.nodeEnv !== after.environment.nodeEnv) {
    warnings.push(`NODE_ENV differs: ${String(before.environment.nodeEnv)} vs ${String(after.environment.nodeEnv)}`);
  }
  if (before.environment.runtimeVersion !== after.environment.runtimeVersion) {
    warnings.push(`Runtime version differs: ${before.environment.runtimeVersion} vs ${after.environment.runtimeVersion}`);
  }
  return { mismatches, warnings };
}

function isStatusRegression(
  before: BenchmarkRouteResult,
  after: BenchmarkRouteResult,
  maxErrorRate: number,
): boolean {
  if (before.errorRate <= maxErrorRate && after.errorRate > maxErrorRate) return true;
  const had2xx = Object.keys(before.statusCodes).some((c) => {
    const code = Number(c);
    return code >= 200 && code < 300 && (before.statusCodes[c] ?? 0) > 0;
  });
  const afterHas5xxOrTimeout =
    after.timeouts > 0 ||
    Object.keys(after.statusCodes).some((c) => Number(c) >= 500 && (after.statusCodes[c] ?? 0) > 0);
  const beforeHas5xxOrTimeout =
    before.timeouts > 0 ||
    Object.keys(before.statusCodes).some((c) => Number(c) >= 500 && (before.statusCodes[c] ?? 0) > 0);
  return had2xx && !beforeHas5xxOrTimeout && afterHas5xxOrTimeout;
}

function selectInferenceSamples(
  before: BenchmarkRouteResult,
  after: BenchmarkRouteResult,
): {
  readonly unit: 'process-runs' | 'sample-windows';
  readonly beforeValues: readonly number[];
  readonly afterValues: readonly number[];
  readonly minUnitCount: number;
} {
  if (before.processRuns.length >= 3 && after.processRuns.length >= 3) {
    return {
      unit: 'process-runs',
      beforeValues: before.processRuns.map((r) => r.medianRps),
      afterValues: after.processRuns.map((r) => r.medianRps),
      minUnitCount: 3,
    };
  }
  return {
    unit: 'sample-windows',
    beforeValues: before.samples.map((s) => s.rps),
    afterValues: after.samples.map((s) => s.rps),
    minUnitCount: DEFAULT_SAMPLES,
  };
}

function recomputeRouteWithinCv(route: BenchmarkRouteResult): number {
  if (route.processRuns.length > 0) {
    const perRunCvs: number[] = [];
    for (const pr of route.processRuns) {
      if (pr.samples.length >= 2) {
        perRunCvs.push(cvPct(pr.samples.map((s) => s.rps)));
      }
    }
    if (perRunCvs.length > 0) return mean(perRunCvs);
  }
  return route.samples.length >= 2 ? cvPct(route.samples.map((s) => s.rps)) : 0;
}

function isReportActuallyGateEligible(report: BenchmarkReport): boolean {
  return (
    report.releaseGateEligible &&
    !report.quickMode &&
    report.environment.comparabilityKey.processRepetitions >= 3 &&
    report.routes.length > 0 &&
    report.routes.every((r) => r.quality.confidence !== 'insufficient' && r.processRuns.length >= 3)
  );
}

export function compareBenchmarks(
  rawBefore: unknown,
  rawAfter: unknown,
  opts: BenchmarkCompareOptions = {},
): BenchmarkDiffReport {
  const before = validateBenchmarkReport(rawBefore);
  const after = validateBenchmarkReport(rawAfter);
  const thresholdPct = clampFinite(opts.thresholdPct, DEFAULT_THRESHOLD_PCT, 0);
  const alpha = clampFinite(opts.alpha, DEFAULT_ALPHA, 1e-6, 0.5);
  const maxCvPct = clampFinite(opts.maxCvPct, DEFAULT_MAX_CV_PCT, 1);
  const maxErrorRate = clampFinite(opts.maxErrorRate, DEFAULT_MAX_ERROR_RATE, 0, 1);
  const forceCompare = opts.forceCompare === true;

  const { mismatches, warnings } = checkComparability(before, after);
  const comparable = mismatches.length === 0;
  const forcedComparison = !comparable && forceCompare;
  if (forcedComparison) {
    warnings.push('Forced comparison across incompatible environments: ineligible for release gates.');
  }
  if (before.quickMode || after.quickMode) {
    warnings.push('One or both reports were captured in quick mode: ineligible for release gates.');
  }

  const beforeMap = new Map<string, BenchmarkRouteResult>();
  for (const r of before.routes) beforeMap.set(`${r.method} ${r.path}`, r);
  const afterMap = new Map<string, BenchmarkRouteResult>();
  for (const r of after.routes) afterMap.set(`${r.method} ${r.path}`, r);

  const addedRoutes: string[] = [];
  const removedRoutes: string[] = [];
  for (const k of afterMap.keys()) {
    if (!beforeMap.has(k)) addedRoutes.push(k);
  }
  for (const k of beforeMap.keys()) {
    if (!afterMap.has(k)) removedRoutes.push(k);
  }

  const routeDiffs: BenchmarkRouteDiff[] = [];
  const counts = { improved: 0, unchanged: 0, noise: 0, regression: 0, insufficientData: 0 };

  for (const [key, bRoute] of beforeMap) {
    const aRoute = afterMap.get(key);
    if (aRoute === undefined) continue;

    const reasons: string[] = [];
    const statusReg = isStatusRegression(bRoute, aRoute, maxErrorRate);
    const { unit, beforeValues, afterValues, minUnitCount } = selectInferenceSamples(bRoute, aRoute);
    const tRes = welchTTest(beforeValues, afterValues, alpha);
    const effectiveBeforeCv = Math.max(bRoute.quality.cvPct, cvPct(beforeValues), recomputeRouteWithinCv(bRoute));
    const effectiveAfterCv = Math.max(aRoute.quality.cvPct, cvPct(afterValues), recomputeRouteWithinCv(aRoute));
    const combinedCv = Math.hypot(effectiveBeforeCv, effectiveAfterCv);
    const practicalThresholdPct = Math.max(thresholdPct, 2 * combinedCv);
    const p99Comparable =
      bRoute.latencyQuality.reliable.p99 &&
      aRoute.latencyQuality.reliable.p99 &&
      bRoute.latencyQuality.observations >= P99_MIN_OBSERVATIONS &&
      aRoute.latencyQuality.observations >= P99_MIN_OBSERVATIONS;
    const p99DeltaPct =
      p99Comparable && bRoute.latency.p99Ms > 0
        ? ((aRoute.latency.p99Ms - bRoute.latency.p99Ms) / bRoute.latency.p99Ms) * 100
        : undefined;
    if (!p99Comparable) {
      reasons.push(
        `p99 comparison suppressed: baseline obs=${String(bRoute.latencyQuality.observations)}, current obs=${String(aRoute.latencyQuality.observations)} (requires >= 1000 each).`,
      );
    }

    const lowQuality =
      bRoute.quality.confidence === 'insufficient' ||
      aRoute.quality.confidence === 'insufficient' ||
      effectiveBeforeCv > maxCvPct ||
      effectiveAfterCv > maxCvPct ||
      bRoute.totalRequests === 0 ||
      aRoute.totalRequests === 0 ||
      beforeValues.length < minUnitCount ||
      afterValues.length < minUnitCount ||
      !isFiniteNumber(tRes.deltaPct) ||
      !isFiniteNumber(tRes.pValue) ||
      !isFiniteNumber(tRes.ci95[0]) ||
      !isFiniteNumber(tRes.ci95[1]) ||
      bRoute.rps <= 0;

    let verdict: BenchmarkVerdict;
    if (statusReg) {
      verdict = 'REGRESSION';
      reasons.push(
        `Behavioral regression: errorRate went from ${(bRoute.errorRate * 100).toFixed(2)}% to ${(aRoute.errorRate * 100).toFixed(2)}%.`,
      );
    } else if ((!comparable && !forceCompare) || lowQuality) {
      verdict = 'INSUFFICIENT_DATA';
      if (!comparable && !forceCompare) {
        reasons.push(`Environments are not comparable (${mismatches.join('; ')}).`);
      }
      if (lowQuality) {
        reasons.push('Measurement quality or sample count requirements were not met.');
      }
    } else if (
      tRes.deltaPct < 0 &&
      tRes.pValue < alpha &&
      Math.abs(tRes.deltaPct) >= practicalThresholdPct &&
      tRes.ci95[1] < 0
    ) {
      verdict = 'REGRESSION';
      reasons.push(
        `Throughput dropped ${tRes.deltaPct.toFixed(2)}% (p=${tRes.pValue.toFixed(4)}, 95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%]).`,
      );
    } else if (
      tRes.deltaPct > 0 &&
      tRes.pValue < alpha &&
      tRes.deltaPct >= practicalThresholdPct &&
      tRes.ci95[0] > 0
    ) {
      verdict = 'IMPROVED';
      reasons.push(
        `Throughput improved +${tRes.deltaPct.toFixed(2)}% (p=${tRes.pValue.toFixed(4)}, 95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%]).`,
      );
    } else if (tRes.ci95[0] >= -thresholdPct && tRes.ci95[1] <= thresholdPct) {
      verdict = 'UNCHANGED';
      reasons.push(
        `Equivalent within ±${String(thresholdPct)}% tolerance (95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%]).`,
      );
    } else {
      verdict = 'NOISE';
      reasons.push(
        `Inconclusive change ${tRes.deltaPct.toFixed(2)}% (p=${tRes.pValue.toFixed(4)}, 95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%], practical threshold ${practicalThresholdPct.toFixed(2)}%).`,
      );
    }

    if (verdict === 'REGRESSION') counts.regression++;
    else if (verdict === 'INSUFFICIENT_DATA') counts.insufficientData++;
    else if (verdict === 'IMPROVED') counts.improved++;
    else if (verdict === 'UNCHANGED') counts.unchanged++;
    else counts.noise++;

    routeDiffs.push({
      method: bRoute.method,
      path: bRoute.path,
      verdict,
      statisticalUnit: unit,
      sampleCountBefore: beforeValues.length,
      sampleCountAfter: afterValues.length,
      beforeRps: bRoute.rps,
      afterRps: aRoute.rps,
      deltaPct: isFiniteNumber(tRes.deltaPct) ? tRes.deltaPct : 0,
      pValue: isFiniteNumber(tRes.pValue) ? tRes.pValue : 1,
      degreesOfFreedom: isFiniteNumber(tRes.df) ? tRes.df : 0,
      ci95: [
        isFiniteNumber(tRes.ci95[0]) ? tRes.ci95[0] : 0,
        isFiniteNumber(tRes.ci95[1]) ? tRes.ci95[1] : 0,
      ],
      practicalThresholdPct,
      combinedCvPct: combinedCv,
      statusRegression: statusReg,
      p99Comparable,
      ...(p99DeltaPct !== undefined ? { p99DeltaPct } : {}),
      beforeP99Ms: bRoute.latency.p99Ms,
      afterP99Ms: aRoute.latency.p99Ms,
      reasons,
    });
  }

  let overallVerdict: BenchmarkVerdict;
  if (counts.regression > 0) overallVerdict = 'REGRESSION';
  else if ((!comparable && !forceCompare) || counts.insufficientData > 0 || routeDiffs.length === 0) {
    overallVerdict = 'INSUFFICIENT_DATA';
  } else if (counts.noise > 0) overallVerdict = 'NOISE';
  else if (counts.improved > 0) overallVerdict = 'IMPROVED';
  else overallVerdict = 'UNCHANGED';

  const releaseGateEligible =
    comparable &&
    !forcedComparison &&
    isReportActuallyGateEligible(before) &&
    isReportActuallyGateEligible(after) &&
    counts.insufficientData === 0;

  return {
    schema: 'nextrush.benchmark-diff.v1',
    verdict: overallVerdict,
    comparable,
    forcedComparison,
    releaseGateEligible,
    thresholdPct,
    alpha,
    comparabilityMismatches: mismatches,
    environmentWarnings: warnings,
    routes: routeDiffs,
    addedRoutes,
    removedRoutes,
    summary: counts,
  };
}
