import { METRICS_INTERVAL_MS } from '../../catalog/constants.js';
import {
  buildUrl,
  cleanupWrkScripts,
  finalizeSessionMetrics,
  runBenchmark,
  warmup,
} from './bench-exec.js';
import { logError, logResult, logStep, logWarn } from '../core/logging.js';
import { startMetricsSampling, summarizeWindow } from './metrics.js';
import { startPerfStat } from './perf-stat.js';
import { runtimeOf } from '../exec/runtimes.js';
import { startServer, stopServer } from '../exec/server.js';
import { isInvalidRun } from '../core/stats.js';

export async function measureRun(tool, scenario, conn, session) {
  const { port, duration, threads, clientPinCores, runId, enablePerf, perfEvents, serverPid, rate } = session;
  const perfHandle = enablePerf ? startPerfStat(serverPid, { events: perfEvents }) : null;
  const windowSampler = startMetricsSampling(serverPid, METRICS_INTERVAL_MS);
  let result;
  try {
    result = await runBenchmark(tool, {
      url: buildUrl(scenario, port),
      connections: conn,
      threads,
      duration,
      scenario,
      clientPinCores,
      runId,
      rate,
    });
  } finally {
    const windowSamples = windowSampler.stop();
    if (result) result.resources = summarizeWindow(windowSamples, METRICS_INTERVAL_MS);
    if (perfHandle) {
      const perf = await perfHandle.stop(result?.requests ?? 0);
      if (perf && result) result.perf = perf;
    }
  }
  if (isInvalidRun(scenario, result)) {
    logWarn(`    Non-2xx (${result.errors.nonOk}) in a success scenario — run excluded from stats.`);
  }
  logResult('    RPS', Math.round(result.rps).toLocaleString());
  logResult('    Latency p50', result.latency.p50 || 'N/A');
  logResult('    Latency p99', result.latency.p99 || 'N/A');
  if (result.perf) {
    logResult('    Perf', `${result.perf.ipc ?? '—'} IPC · ${result.perf.cyclesPerReq ?? '—'} cycles/req`);
  }
  return result;
}

export async function runFrameworkSession(tool, framework, opts, results, body, { warnOnStarved, cleanupScripts }) {
  const { port, profile, pinCores, clientPinCores, traceGc, runId } = opts;
  const warmupFailures = [];
  let serverHandle;
  let metrics;
  try {
    logStep(`Starting ${framework.name} server...`);
    serverHandle = await startServer(framework.file, port, { traceGc, pinCores, runtime: runtimeOf(framework) });
    logStep(`Server started (PID: ${serverHandle.child.pid})`);

    logStep(`Warming up framework (${profile.warmupDuration})...`);
    await warmup(tool, profile.warmupDuration, port, warmupFailures, clientPinCores, runId);

    metrics = startMetricsSampling(serverHandle.child.pid, METRICS_INTERVAL_MS);
    await body({ serverPid: serverHandle.child.pid, warmupFailures });

    if (warmupFailures.length > 0) results.warmupFailures = warmupFailures;
    Object.assign(results, finalizeSessionMetrics(metrics, serverHandle, { warnOnStarved }));
  } catch (err) {
    logError(`Failed benchmarking ${framework.name}: ${err.message}`);
    results.error = err.message;
  } finally {
    metrics?.stop();
    if (serverHandle) {
      logStep(`Stopping ${framework.name} server...`);
      await stopServer(serverHandle);
    }
    if (cleanupScripts && runId) cleanupWrkScripts(runId);
  }
  return results;
}
