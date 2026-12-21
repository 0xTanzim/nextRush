import { readFileSync } from 'node:fs';
import { LISTEN_HOST, METRICS_INTERVAL_MS } from '../../catalog/constants.js';
import { FRAMEWORKS } from '../../catalog/frameworks.js';
import {
  buildUrl,
  cleanupWrkScripts,
  finalizeSessionMetrics,
  resolveTargetHost,
  runBenchmark,
  warmup,
} from './bench-exec.js';
import { logError, logResult, logStep, logWarn } from '../core/logging.js';
import { parseProcStatProcess, startMetricsSampling, summarizeWindow } from './metrics.js';
import { startPerfStat } from './perf-stat.js';
import { runtimeOf } from '../exec/runtimes.js';
import { startServer, stopServer } from '../exec/server.js';
import { isInvalidRun } from '../core/stats.js';

async function callRemoteAgent(path, payload) {
  const baseUrl = process.env.REMOTE_AGENT_URL?.trim();
  const token = process.env.NB_AGENT_TOKEN?.trim() || '';
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-nb-token': token } : {}),
    },
    body: JSON.stringify(payload ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.message || `Remote server agent ${path} failed (${res.status})`);
  }
  return data;
}

function resolveFrameworkId(framework, opts) {
  if (opts.frameworkId) return opts.frameworkId;
  return Object.keys(FRAMEWORKS).find((id) => FRAMEWORKS[id] === framework || FRAMEWORKS[id].file === framework.file) ?? null;
}

export async function measureRun(tool, scenario, conn, session) {
  const { port, duration, threads, clientPinCores, runId, enablePerf, perfEvents, serverPid, serverStarttime = null, rate } = session;
  const hasLocalPid = typeof serverPid === 'number' && serverPid > 0;
  const perfHandle = enablePerf && hasLocalPid ? startPerfStat(serverPid, { events: perfEvents }) : null;
  const windowSampler = hasLocalPid
    ? startMetricsSampling(serverPid, METRICS_INTERVAL_MS, { expectedStarttime: serverStarttime })
    : null;
  const windowStartMs = performance.now();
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
    const windowEndMs = performance.now();
    const windowSamples = windowSampler ? await windowSampler.stopAndDrain({ boundary: true }) : null;
    if (result && windowSamples) {
      const samplerMeta = windowSampler.getMeta();
      const summary = summarizeWindow(windowSamples, METRICS_INTERVAL_MS, undefined, { windowStartMs, windowEndMs });
      if (samplerMeta.pidReused === true || samplerMeta.status === 'failed' || samplerMeta.status === 'invalid') {
        summary.starved = true;
        summary.cpuAvgPct = null;
        summary.rssPeakBytes = null;
      }
      result.resources = { ...summary, samplerMeta };
    }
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
  const targetHost = resolveTargetHost();
  const remoteAgentUrl = process.env.REMOTE_AGENT_URL?.trim() || '';
  const isRemoteHost = Boolean(remoteAgentUrl) || (targetHost !== LISTEN_HOST && targetHost !== 'localhost' && targetHost !== '127.0.0.1');
  const warmupFailures = [];
  let serverHandle;
  let metrics;
  let remoteStarted = false;
  try {
    if (isRemoteHost) {
      if (remoteAgentUrl) {
        const frameworkId = resolveFrameworkId(framework, opts);
        if (!frameworkId) throw new Error(`Cannot resolve frameworkId for remote server ${framework.name}`);
        logStep(`Starting remote ${framework.name} server via ${remoteAgentUrl}...`);
        await callRemoteAgent('/start', { frameworkId, port, traceGc, pinCores });
        remoteStarted = true;
      } else {
        logStep(`Targeting remote ${framework.name} server at ${targetHost}:${port}...`);
      }
      logStep(`Warming up framework (${profile.warmupDuration})...`);
      await warmup(tool, profile.warmupDuration, port, warmupFailures, clientPinCores, runId);
      await body({ serverPid: null, warmupFailures });
      if (warmupFailures.length > 0) results.warmupFailures = warmupFailures;
    } else {
      logStep(`Starting ${framework.name} server...`);
      serverHandle = await startServer(framework.file, port, { traceGc, pinCores, runtime: runtimeOf(framework) });
      logStep(`Server started (PID: ${serverHandle.child.pid})`);

      logStep(`Warming up framework (${profile.warmupDuration})...`);
      await warmup(tool, profile.warmupDuration, port, warmupFailures, clientPinCores, runId);

      let serverStarttime = null;
      if (process.platform === 'linux') {
        try {
          serverStarttime = parseProcStatProcess(readFileSync(`/proc/${serverHandle.child.pid}/stat`, 'utf8'))?.starttime ?? null;
        } catch {
        }
      }
      metrics = startMetricsSampling(serverHandle.child.pid, METRICS_INTERVAL_MS, { expectedStarttime: serverStarttime });
      const sessionStartMs = performance.now();
      await body({ serverPid: serverHandle.child.pid, serverStarttime, warmupFailures });
      const sessionEndMs = performance.now();

      if (warmupFailures.length > 0) results.warmupFailures = warmupFailures;
      Object.assign(
        results,
        await finalizeSessionMetrics(metrics, serverHandle, {
          warnOnStarved,
          windowStartMs: sessionStartMs,
          windowEndMs: sessionEndMs,
        })
      );
    }
  } catch (err) {
    logError(`Failed benchmarking ${framework.name}: ${err.message}`);
    results.error = err.message;
  } finally {
    await metrics?.stopAndDrain();
    if (remoteStarted) {
      logStep(`Stopping remote ${framework.name} server...`);
      try {
        const remoteMetrics = await callRemoteAgent('/stop', { warnOnStarved });
        const { memory, cpu, gc, sampleCoverage } = remoteMetrics;
        if (memory || cpu || gc || sampleCoverage) {
          Object.assign(results, { memory, cpu, gc, sampleCoverage });
        }
      } catch (stopErr) {
        logWarn(`Failed stopping remote ${framework.name} server: ${stopErr.message}`);
      }
    }
    if (serverHandle) {
      logStep(`Stopping ${framework.name} server...`);
      await stopServer(serverHandle);
    }
    if (cleanupScripts && runId) cleanupWrkScripts(runId);
  }
  return results;
}
