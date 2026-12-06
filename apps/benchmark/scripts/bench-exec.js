import { LISTEN_HOST, METRICS_INTERVAL_MS, WARMUP_CONNECTIONS, WARMUP_THREADS } from '../catalog/constants.js';
import { getDriver } from '../src/drivers/index.js';
import {
  analyzeCpuSamples,
  analyzeGcEvents,
  analyzeMemorySamples,
  analyzeSampleCoverage,
  MIN_SAMPLE_COVERAGE_PCT,
} from '../src/measure/metrics.js';
import { MAX_CLIENT_CPU_BUSY_PCT, startCpuWindow } from '../src/measure/cpu-busy.js';
import { expandCpuList, resolveClientThreads } from '../src/exec/system.js';
import { cleanupGeneratedScripts } from '../src/drivers/wrk.js';
import { logWarn } from '../src/core/logging.js';
import { parseDuration, sleep } from '../src/core/time.js';
import { warmupConnectionsForScenario } from '../src/cli/scenario-connections.js';

export function buildUrl(scenario, port) {
  return `http://${LISTEN_HOST}:${port}${scenario.path}`;
}

export async function runBenchmark(tool, opts) {
  const driver = getDriver(tool);
  const clientCpus = opts.clientPinCores ? expandCpuList(opts.clientPinCores) : [];
  const window = clientCpus.length > 0 ? startCpuWindow(clientCpus, opts.readCpuStat ? { read: opts.readCpuStat } : undefined) : null;
  const result = await driver.run({
    url: opts.url,
    scenario: opts.scenario,
    connections: opts.connections,
    threads: opts.threads,
    duration: opts.duration,
    pinCores: opts.clientPinCores ?? null,
    runId: opts.runId,
    rate: opts.rate ?? null,
  });
  const clientCpu = window?.stop() ?? null;
  if (!clientCpu) return result;
  if (clientCpu.busyPct > MAX_CLIENT_CPU_BUSY_PCT) {
    logWarn(`Load generator used ${clientCpu.busyPct}% of its pinned CPUs (limit ${MAX_CLIENT_CPU_BUSY_PCT}%) — the client may be the bottleneck.`);
  }
  return { ...result, clientCpu };
}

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

export async function warmup(tool, durationStr, port, failures, clientPinCores = null, runId = 'warmup') {
  if (!durationStr || parseDuration(durationStr) <= 0) return;
  await warmupUrl(tool, { url: `http://${LISTEN_HOST}:${port}/`, durationStr, clientPinCores, runId }, failures);
}

export async function warmupScenario(
  tool,
  scenario,
  durationStr,
  port,
  runId,
  failures,
  clientPinCores = null,
  { connections = WARMUP_CONNECTIONS } = {}
) {
  if (!durationStr || parseDuration(durationStr) <= 0) return null;
  const warmed = warmupConnectionsForScenario(scenario, connections);
  await warmupUrl(tool, {
    url: buildUrl(scenario, port),
    durationStr,
    method: scenario.method,
    body: scenario.body,
    headers: scenario.headers,
    connections: warmed,
    clientPinCores,
    runId,
  }, failures);
  await sleep(200);
  return { connections: warmed, duration: durationStr };
}

export function cleanupWrkScripts(runId) {
  cleanupGeneratedScripts(runId);
}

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

