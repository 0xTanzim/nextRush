/**
 * Benchmark execution — URL building, single measurement, and warmup.
 * Extracted from run.js to keep the orchestrator lean (audit ARCH-02).
 * The per-framework measurement loops live in `bench-exec-single.js`
 * (one process, internally repeating) and `bench-rotation.js` (counterbalanced
 * cross-framework comparison) — split out to stay under the 300-line cap once
 * rotation support was added (`fix-benchmark-position-bias`).
 */

import { LISTEN_HOST, METRICS_INTERVAL_MS, WARMUP_CONNECTIONS, WARMUP_THREADS } from '../config/constants.js';
import { getDriver } from './lib/drivers/index.js';
import {
  analyzeCpuSamples,
  analyzeGcEvents,
  analyzeMemorySamples,
  analyzeSampleCoverage,
  MIN_SAMPLE_COVERAGE_PCT,
} from './lib/metrics.js';
import { resolveClientThreads } from './lib/system.js';
import { cleanupGeneratedScripts, logWarn, parseDuration, sleep } from './utils.js';
import { warmupConnectionsForScenario } from './lib/scenario-connections.js';

export function buildUrl(scenario, port) {
  return `http://${LISTEN_HOST}:${port}${scenario.path}`;
}

/**
 * Run one measured benchmark for a scenario through the pluggable DriverRegistry.
 */
export async function runBenchmark(tool, opts) {
  const driver = getDriver(tool);
  return driver.run({
    url: opts.url,
    scenario: opts.scenario,
    connections: opts.connections,
    threads: opts.threads,
    duration: opts.duration,
    pinCores: opts.clientPinCores ?? null,
    runId: opts.runId,
    latencyCorrection: opts.latencyCorrection ?? false,
  });
}

/** Warm a specific URL with real traffic through the isolated driver layer. */
async function warmupUrl(
  tool,
  { url, durationStr, method = 'GET', body, headers, connections = WARMUP_CONNECTIONS, clientPinCores = null, runId = 'warmup' },
  failures
) {
  try {
    const driver = getDriver(tool);
    const { threads } = resolveClientThreads(WARMUP_THREADS, clientPinCores);
    await driver.run({
      url,
      scenario: { id: 'warmup', method, body, headers },
      connections,
      threads: Math.min(threads, connections),
      duration: durationStr,
      pinCores: clientPinCores,
      runId,
    });
  } catch (err) {
    logWarn(`Warmup for ${url} encountered an error (non-fatal)`);
    if (failures) failures.push(`Warmup for ${url}: ${err?.message || err || 'unknown error'}`);
  }
}

/** Framework-level warmup — primes core dispatch via the root route. */
export async function warmup(tool, durationStr, port, failures, clientPinCores = null, runId = 'warmup') {
  if (!durationStr || parseDuration(durationStr) <= 0) return;
  await warmupUrl(tool, { url: `http://${LISTEN_HOST}:${port}/`, durationStr, clientPinCores, runId }, failures);
}

/** Per-scenario warmup — primes the scenario's specific code path (FAIR-09). */
export async function warmupScenario(tool, scenario, durationStr, port, runId, failures, clientPinCores = null) {
  if (!durationStr || parseDuration(durationStr) <= 0) return;
  await warmupUrl(tool, {
    url: buildUrl(scenario, port),
    durationStr,
    method: scenario.method,
    body: scenario.body,
    headers: scenario.headers,
    // A capped scenario must not be warmed at a concurrency it is never
    // measured at — that would saturate the server right before timing it.
    connections: warmupConnectionsForScenario(scenario, WARMUP_CONNECTIONS),
    clientPinCores,
    runId,
  }, failures);
  await sleep(200);
}

/** Remove every wrk script generated for one run. Safe to call even if none were ever written. */
export function cleanupWrkScripts(runId) {
  cleanupGeneratedScripts(runId);
}

/**
 * Stop `/proc` metrics sampling and compute normalized memory/CPU/GC/coverage fields.
 */
export function finalizeSessionMetrics(metrics, serverHandle, { warnOnStarved = true } = {}) {
  const samples = metrics ? metrics.stop() : [];
  const sampleCoverage = analyzeSampleCoverage(samples, METRICS_INTERVAL_MS);
  if (warnOnStarved && sampleCoverage.starved) {
    logWarn(
      `Metrics sampler covered only ${sampleCoverage.coveragePct}% of its window (min ${MIN_SAMPLE_COVERAGE_PCT}%) — ` +
        'CPU/RSS aggregates for this framework describe idle gaps, not load.'
    );
  }
  return {
    memory: analyzeMemorySamples(samples),
    cpu: analyzeCpuSamples(samples),
    gc: analyzeGcEvents(serverHandle?.gcEvents ?? []),
    sampleCoverage,
  };
}

/**
 * Run the full measurement loop for one framework: start → warm → per-scenario
 * per-concurrency runs → memory/GC → stop. Returns the framework result object.
 *
 * Retained for callers that measure a single framework in isolation (no
 * cross-framework ranking, so no position bias to counterbalance) — internally
 * repeats within ONE process, unlike `runRotatedComparison`. Lives in its own
 * file, `bench-exec-single.js`, imported directly by `run.js` — NOT
 * re-exported here, to avoid a circular import back into this module.
 */
