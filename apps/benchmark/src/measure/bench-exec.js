import os from 'node:os';
import { LISTEN_HOST, METRICS_INTERVAL_MS, WARMUP_CONNECTIONS, WARMUP_THREADS } from '../../catalog/constants.js';
import { getDriver } from '../drivers/index.js';
import {
  analyzeCpuSamples,
  analyzeGcEvents,
  analyzeMemorySamples,
  analyzeSampleCoverage,
  MIN_SAMPLE_COVERAGE_PCT,
} from './metrics.js';
import { MAX_CLIENT_CPU_BUSY_PCT, startCpuWindow } from './cpu-busy.js';
import { expandCpuList, resolveClientThreads } from '../exec/system.js';
import { readCgroupV2Metrics } from '../exec/cgroup-v2.js';
import { cleanupGeneratedScripts } from '../drivers/wrk.js';
import { METRIC_STATUS } from '../core/metric-status.js';
import { logWarn } from '../core/logging.js';
import { parseDuration, sleep } from '../core/time.js';
import { warmupConnectionsForScenario } from './scenario-connections.js';

export function resolveTargetHost() {
  const host = process.env.TARGET_HOST?.trim();
  return host && host.length > 0 ? host : LISTEN_HOST;
}

export function buildUrl(scenario, port, host = resolveTargetHost()) {
  return `http://${host}:${port}${scenario.path}`;
}

export async function runBenchmark(tool, opts) {
  const driver = getDriver(tool);
  const clientCpus = opts.clientPinCores
    ? expandCpuList(opts.clientPinCores)
    : opts.sampleAllClientCpus === true
      ? Array.from({ length: os.cpus().length }, (_, i) => i)
      : [];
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
  await warmupUrl(tool, { url: `http://${resolveTargetHost()}:${port}/`, durationStr, clientPinCores, runId }, failures);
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

export async function finalizeSessionMetrics(
  metrics,
  serverHandle,
  { warnOnStarved = true, windowStartMs = null, windowEndMs = null } = {}
) {
  const samples = metrics ? await (metrics.stopAndDrain ? metrics.stopAndDrain() : metrics.stop()) : [];
  const samplerMeta = metrics?.getMeta?.() ?? null;
  const sampleCoverage = analyzeSampleCoverage(samples, METRICS_INTERVAL_MS, { windowStartMs, windowEndMs });
  if (samplerMeta && (samplerMeta.pidReused === true || samplerMeta.status === 'failed' || samplerMeta.status === 'invalid')) {
    sampleCoverage.starved = true;
    sampleCoverage.samplerInvalidReason = samplerMeta.pidReused ? 'pid_reused' : `sampler_${samplerMeta.status}`;
  }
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
    ...(samplerMeta ? { samplerMeta } : {}),
    cgroupMemory: serverHandle?.cgroupDir
      ? readCgroupV2Metrics(serverHandle.cgroupDir)
      : {
          status: METRIC_STATUS.UNAVAILABLE,
          reason: 'no_verified_server_cgroup_dir',
        },
  };
}

