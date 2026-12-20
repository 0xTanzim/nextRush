import { NextRushError } from '@nextrush/errors';
import type { BenchmarkReport } from '@nextrush/types';

export const VALID_BENCHMARK_CONFIDENCE = new Set<string>(['high', 'moderate', 'low', 'insufficient']);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function clampFinite(
  value: number | undefined,
  fallback: number,
  min: number,
  max = Number.POSITIVE_INFINITY,
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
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
    (r.quality.confidence !== undefined && (typeof r.quality.confidence !== 'string' || !VALID_BENCHMARK_CONFIDENCE.has(r.quality.confidence)))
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
