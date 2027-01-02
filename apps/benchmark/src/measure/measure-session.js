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
import { createTelemetryCoordinator } from './telemetry-coordinator.js';
import { startPerfStat } from './perf-stat.js';
import { runtimeOf } from '../exec/runtimes.js';
import { startServer, stopServer } from '../exec/server.js';
import { isInvalidRun } from '../core/stats.js';
import {
  REMOTE_HEARTBEAT_INTERVAL_MS,
  REMOTE_LEASE_TTL_MS,
  combineRemoteCellEvidence,
  computeClockSync,
} from '../core/remote-protocol.js';
import {
  probeCgroupCapabilities,
  resolveProcessCgroupV2Dir,
  verifyPlacement,
  verifyScopeEmpty,
} from '../exec/cgroup-v2.js';
import { buildScopeUnitName, DEFAULT_POLICY_CONFIG, RUN_MODES } from '../core/policy.js';
import { readBootId } from '../exec/system.js';

async function syncRemoteClock(callFn, sampleCount = 3) {
  const samples = [];
  for (let i = 0; i < sampleCount; i += 1) {
    try {
      const t1 = Date.now();
      const res = await callFn('/v2/session/clock-sync', { t1ClientWallMs: t1 });
      const t4 = Date.now();
      if (Number.isFinite(res?.t2ServerWallMs) && Number.isFinite(res?.t3ServerWallMs)) {
        samples.push({ t1, t2: res.t2ServerWallMs, t3: res.t3ServerWallMs, t4 });
      }
    } catch {
      break;
    }
  }
  return computeClockSync(samples);
}

function createRemoteTelemetryBridge({
  clientTelemetry,
  callRemote,
  mode,
  getClockSync,
  getBootId,
  markBootIdChanged,
  isBootIdChanged,
  maxClockUncertaintyMs = DEFAULT_POLICY_CONFIG.maxClockUncertaintyMs,
}) {
  let activeRemoteBegin = null;
  const checkBootId = (res) => {
    const expectedBootId = getBootId();
    if (expectedBootId && res?.bootId && res.bootId !== expectedBootId) {
      markBootIdChanged();
    }
  };
  return {
    start: () => clientTelemetry.start(),
    stopAndDrain: (options) => clientTelemetry.stopAndDrain(options),
    beginCell: (cellId, meta) => {
      clientTelemetry.beginCell(cellId, meta);
      activeRemoteBegin = callRemote('/v2/cell/begin', {
        cellId,
        scenarioId: meta?.scenarioId ?? null,
        connections: meta?.connections ?? null,
      })
        .then((res) => {
          checkBootId(res);
          return res;
        })
        .catch((err) => {
          logWarn(`Remote /v2/cell/begin failed for ${cellId}: ${err.message}`);
          return null;
        });
      return activeRemoteBegin;
    },
    endCell: async (cellId) => {
      const beginRes = activeRemoteBegin ? await activeRemoteBegin : null;
      activeRemoteBegin = null;
      const clientCell = await clientTelemetry.endCell(cellId);
      let serverCell = null;
      if (beginRes && beginRes.ok !== false && !isBootIdChanged()) {
        try {
          const endRes = await callRemote('/v2/cell/end', { cellId });
          checkBootId(endRes);
          serverCell = endRes?.serverCellEvidence ?? null;
        } catch (err) {
          logWarn(`Remote /v2/cell/end failed for ${cellId}: ${err.message}`);
          serverCell = null;
        }
      }
      const clockSync = getClockSync();
      const combined = combineRemoteCellEvidence(clientCell, serverCell, {
        mode,
        clockSync,
        serverBootIdChanged: isBootIdChanged(),
        maxClockUncertaintyMs,
      });
      return {
        ...combined,
        validity: {
          status: combined.status,
          reasonCodes: combined.reasonCodes,
          policyVersion: combined.policyVersion,
        },
        clockSync,
        clientCell,
        serverCell,
      };
    },
  };
}

async function callRemoteAgent(path, payload) {
  const baseUrl = process.env.REMOTE_AGENT_URL?.trim();
  const token = process.env.NB_AGENT_TOKEN?.trim() || '';
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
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
  const coordinator = session.telemetry ?? null;
  const windowSampler =
    !coordinator && hasLocalPid
      ? startMetricsSampling(serverPid, METRICS_INTERVAL_MS, { expectedStarttime: serverStarttime })
      : null;
  const cellId = `${runId ?? 'run'}|${scenario?.id ?? 'scenario'}|${conn}`;
  const beginRes = coordinator ? coordinator.beginCell(cellId, { frameworkId: session.frameworkId ?? null, scenarioId: scenario?.id ?? null, connections: conn }) : null;
  if (beginRes && typeof beginRes.then === 'function') await beginRes;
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
      sampleAllClientCpus: Boolean(process.env.REMOTE_AGENT_URL?.trim()),
      runId,
      rate,
    });
  } finally {
    const windowEndMs = performance.now();
    const cellEvidence = coordinator ? await coordinator.endCell(cellId) : null;
    if (result && cellEvidence) {
      result.evidence = cellEvidence;
    }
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
    if (result?.evidence?.validity?.status === 'INVALID_CONTAMINATED') {
      const reasons = result.evidence.validity.reasonCodes?.join(', ') || 'unknown';
      logWarn(`    Contaminated run (${reasons}) — run excluded from stats.`);
    } else if (typeof result?.requests === 'number' && result.requests <= 0) {
      logWarn('    No requests recorded — run excluded from stats.');
    } else if (result?.distributionIntegrity?.valid === false) {
      logWarn('    Invalid latency/status distribution — run excluded from stats.');
    } else if ((result?.errors?.nonOk || 0) > 0) {
      logWarn(`    Non-2xx (${result.errors.nonOk}) in a success scenario — run excluded from stats.`);
    } else {
      const errs = result?.errors ?? {};
      const detail = `connect=${errs.connect ?? 0}, read=${errs.read ?? 0}, write=${errs.write ?? 0}, timeout=${errs.timeout ?? 0}, total=${errs.total ?? 0}`;
      logWarn(`    Invalid run (${detail}) — run excluded from stats.`);
    }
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
  let remoteSessionId = null;
  let remoteBootId = null;
  let remoteBootIdChanged = false;
  let remoteClockSync = null;
  let remoteHeartbeatTimer = null;
  let registeredScopeUnit = null;
  try {
    if (isRemoteHost) {
      const mode = opts.mode ?? RUN_MODES.DEVELOPER;
      let remoteTelemetry = null;
      if (remoteAgentUrl) {
        const frameworkId = resolveFrameworkId(framework, opts);
        if (!frameworkId) throw new Error(`Cannot resolve frameworkId for remote server ${framework.name}`);
        logStep(`Starting remote ${framework.name} server via ${remoteAgentUrl}...`);
        const startRes = await callRemoteAgent('/start', {
          frameworkId,
          port,
          traceGc,
          pinCores,
          mode,
          runId: runId ?? 'remote',
          cgroup: opts.cgroup ?? null,
          leaseTtlMs: REMOTE_LEASE_TTL_MS,
        });
        remoteStarted = true;
        remoteSessionId = startRes?.sessionId ?? null;
        remoteBootId = startRes?.bootId ?? null;
        remoteClockSync = await syncRemoteClock(callRemoteAgent);
        if (remoteSessionId) {
          remoteHeartbeatTimer = setInterval(() => {
            void callRemoteAgent('/v2/session/heartbeat', {
              sessionId: remoteSessionId,
              leaseTtlMs: REMOTE_LEASE_TTL_MS,
            })
              .then((hbRes) => {
                if (remoteBootId && hbRes?.bootId && hbRes.bootId !== remoteBootId) {
                  remoteBootIdChanged = true;
                }
              })
              .catch((hbErr) => {
                logWarn(`Remote heartbeat failed for ${framework.name}: ${hbErr.message}`);
              });
          }, REMOTE_HEARTBEAT_INTERVAL_MS);
          remoteHeartbeatTimer.unref?.();
        }
        const clientCgroupDir = opts.cgroup !== 'off' && process.platform === 'linux'
          ? resolveProcessCgroupV2Dir(process.pid)
          : null;
        const clientScopeMatch = clientCgroupDir
          ? /\/(nextrush-bench-[a-zA-Z0-9._-]+-driver-[a-zA-Z0-9._-]+\.scope)$/.exec(clientCgroupDir)
          : null;
        const clientPlacement = clientScopeMatch
          ? verifyPlacement({
              driver: {
                pid: process.pid,
                expectedPin: clientPinCores,
                scopeUnit: clientScopeMatch[1],
                cgroupDir: clientCgroupDir,
                cgroupProcsVerified: !verifyScopeEmpty(clientCgroupDir).empty,
              },
              capabilities: probeCgroupCapabilities(),
            })
          : null;
        const clientTelemetry = createTelemetryCoordinator({
          serverPid: null,
          intervalMs: METRICS_INTERVAL_MS,
          mode,
          hostRole: 'client',
          placementStrength: clientPlacement?.placementStrength ?? 'unverified',
        });
        remoteTelemetry = createRemoteTelemetryBridge({
          clientTelemetry,
          callRemote: callRemoteAgent,
          mode,
          getClockSync: () => remoteClockSync,
          getBootId: () => remoteBootId,
          markBootIdChanged: () => {
            remoteBootIdChanged = true;
          },
          isBootIdChanged: () => remoteBootIdChanged,
        });
        remoteTelemetry.start();
      } else {
        logStep(`Targeting remote ${framework.name} server at ${targetHost}:${port}...`);
      }
      logStep(`Warming up framework (${profile.warmupDuration})...`);
      await warmup(tool, profile.warmupDuration, port, warmupFailures, clientPinCores, runId);
      try {
        await body({ serverPid: null, warmupFailures, telemetry: remoteTelemetry });
      } finally {
        await remoteTelemetry?.stopAndDrain({ boundary: true });
      }
      if (warmupFailures.length > 0) results.warmupFailures = warmupFailures;
    } else {
      logStep(`Starting ${framework.name} server...`);
      const useCgroup = opts.cgroup !== 'off' && process.platform === 'linux';
      const scopeUnit = useCgroup ? buildScopeUnitName(runId ?? 'run', 'server', process.pid) : null;
      const mode = opts.mode ?? RUN_MODES.DEVELOPER;
      const weights = mode === RUN_MODES.DEVELOPER ? DEFAULT_POLICY_CONFIG.developer.cgroupWeights : DEFAULT_POLICY_CONFIG.controlled.cgroupWeights;
      serverHandle = await startServer(framework.file, port, {
        traceGc,
        pinCores,
        runtime: runtimeOf(framework),
        cgroupOptions: useCgroup ? { enabled: true, scopeUnit, cpuWeight: weights.cpuWeight, ioWeight: weights.ioWeight } : null,
        onSpawn: ({ child, scopeUnit: spawnedUnit }) => {
          registeredScopeUnit = spawnedUnit ?? null;
          let starttime = null;
          if (process.platform === 'linux') {
            try {
              starttime = parseProcStatProcess(readFileSync(`/proc/${child.pid}/stat`, 'utf8'))?.starttime ?? null;
            } catch {
            }
          }
          opts.watchdog?.registerTarget({
            runId: runId ?? 'run',
            role: 'server',
            scopeUnit: spawnedUnit,
            cgroupDir: spawnedUnit ? resolveProcessCgroupV2Dir(child.pid) : null,
            bootId: readBootId(),
            pid: child.pid,
            starttime,
          });
        },
      });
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
      const telemetry = createTelemetryCoordinator({
        serverPid: serverHandle.child.pid,
        intervalMs: METRICS_INTERVAL_MS,
        mode: opts.mode ?? 'developer',
        placementStrength: serverHandle.placement?.placementStrength ?? 'unverified',
      });
      telemetry.start();
      const sessionStartMs = performance.now();
      try {
        await body({ serverPid: serverHandle.child.pid, serverStarttime, warmupFailures, telemetry });
      } finally {
        await telemetry.stopAndDrain({ boundary: true });
      }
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
    if (remoteHeartbeatTimer) {
      clearInterval(remoteHeartbeatTimer);
      remoteHeartbeatTimer = null;
    }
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
      const stopRes = await stopServer(serverHandle);
      if (registeredScopeUnit && stopRes?.cleanupVerified !== false) {
        opts.watchdog?.unregisterTarget(registeredScopeUnit);
      }
    }
    if (cleanupScripts && runId) cleanupWrkScripts(runId);
  }
  return results;
}
