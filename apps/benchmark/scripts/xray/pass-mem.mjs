import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { LISTEN_HOST } from '../../catalog/constants.js';
import { hasBinary } from '../../src/core/binary.js';
import { METRIC_STATUS } from '../../src/core/metric-status.js';
import {
  computeCgroupV2Delta,
  readAncestorCpuMax,
  readCgroupV2Metrics,
  resolveProcessCgroupV2Dir,
  verifyCgroupMembership,
} from '../../src/exec/cgroup-v2.js';
import { getFreePort, killProcessGroup } from '../../src/exec/process-supervisor.js';
import { BunMemoryProvider, NodeMemoryProvider, analyzeSoakMemorySeries, computeObserverOverhead } from '../../src/measure/memory-providers.js';
import { VM_HWM_LIMITATIONS, readSmapsFile, startMetricsSampling } from '../../src/measure/metrics.js';
import { runWrkLoad } from '../../src/measure/xray-load-runner.js';
import { parseTraceGcOutput } from '../../src/measure/xray-parsers.js';
import { buildScenarioUrl, commandForRuntime, startIsolatedServer } from './target-launch.mjs';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runPass4Mem({
  target,
  rt,
  scenario,
  connections,
  threads,
  warmup,
  diagDuration,
  soakDuration = null,
  memIntervalMs = 1000,
  enableHeaptrack = false,
  baselineWrkRps = null,
  pins,
  outDir,
  workDir,
}) {
  if (!hasBinary('wrk')) {
    return {
      status: 'UNAVAILABLE',
      reason: 'Pass 4 memory profiling requires wrk binary',
      cgroupMembership: null,
      cgroupV2: { available: false, cgroupDir: null },
    };
  }
  const memDir = join(outDir, 'mem');
  mkdirSync(memDir, { recursive: true });
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const eluOut = join(memDir, 'elu.json');
  const runtimeMemOut = join(memDir, 'runtime-mem.json');
  const preloadPath = join(workDir, `mem-preload-${rt}.mjs`);
  const effectiveDuration = soakDuration || diagDuration;
  let args = [...target.baseArgs];
  let env = {};

  if (rt === 'node') {
    writeFileSync(preloadPath, NodeMemoryProvider.generatePreloadScript({ sampleIntervalMs: memIntervalMs }));
    args = ['--trace-gc', '--trace-gc-nvp', '--import', preloadPath, ...target.baseArgs];
    env = { NR_XRAY_ELU_OUT: eluOut, NR_XRAY_MEM_OUT: runtimeMemOut };
  } else if (rt === 'bun') {
    writeFileSync(preloadPath, BunMemoryProvider.generatePreloadScript({ sampleIntervalMs: memIntervalMs }));
    const rest = target.baseArgs[0] === 'run' ? target.baseArgs.slice(1) : [...target.baseArgs];
    args = ['--heap-prof-md', `--heap-prof-dir=${memDir}`, '--preload', preloadPath, ...rest];
    env = { NR_XRAY_ELU_OUT: eluOut, NR_XRAY_MEM_OUT: runtimeMemOut };
  }

  const srv = await startIsolatedServer({ cmd: commandForRuntime(rt), args, port, pinCores: pins.serverPin, env, collectOutput: true, isolateCgroup: true });

  let wrkStats = null;
  let cgroupV2 = { available: false, cgroupDir: null };
  let cgroupV2Start = null;
  let cgroupV2Delta = null;
  let ancestorCpuMax = [];
  let cgroupMembership = null;
  let sampler = null;
  try {
    await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p4-warmup' });
    const parentCgroupDir = resolveProcessCgroupV2Dir(process.pid);
    const cgroupDir = resolveProcessCgroupV2Dir(srv.child.pid);
    cgroupMembership = verifyCgroupMembership({ serverCgroupDir: cgroupDir, clientCgroupDir: parentCgroupDir, parentCgroupDir, expectedScopeUnit: srv.scopeUnit });
    if (cgroupDir && cgroupMembership.isolated) {
      cgroupV2Start = readCgroupV2Metrics(cgroupDir);
      ancestorCpuMax = readAncestorCpuMax(cgroupDir);
    }
    const smapsBefore = readSmapsFile(srv.child.pid);
    const gcStdoutStartOffset = srv.getStdout().length;
    const gcStderrStartOffset = srv.getStderr().length;
    sampler = startMetricsSampling(srv.child.pid, memIntervalMs);
    await sampler.sampleOnce();
    const loadStartMs = performance.now();
    wrkStats = await runWrkLoad({ url, scenario, connections, threads, duration: effectiveDuration, clientPin: pins.clientPin, workDir, name: 'p4-mem' });
    const loadDurSec = Math.max(0.1, (performance.now() - loadStartMs) / 1000);
    const gcStdoutSteady = srv.getStdout().slice(gcStdoutStartOffset);
    const gcStderrSteady = srv.getStderr().slice(gcStderrStartOffset);
    const smapsAfter = readSmapsFile(srv.child.pid);
    if (cgroupDir && cgroupMembership.isolated) {
      cgroupV2 = readCgroupV2Metrics(cgroupDir);
      cgroupV2Delta = computeCgroupV2Delta(cgroupV2Start, cgroupV2);
    } else {
      cgroupV2 = { available: false, cgroupDir, reason: cgroupMembership.reason ?? 'not_isolated' };
    }
    const rawSamples = await sampler.stopAndDrain({ boundary: true });
    const samplerMeta = sampler.getMeta();

    let eventLoop = null;
    let runtimeMemory = null;
    try {
      process.kill(srv.child.pid, 'SIGTERM');
      await SLEEP(400);
      if (existsSync(eluOut)) eventLoop = JSON.parse(readFileSync(eluOut, 'utf8'));
      if (existsSync(runtimeMemOut)) runtimeMemory = JSON.parse(readFileSync(runtimeMemOut, 'utf8'));
    } catch {}

    const tsOf = (s) => (typeof s?.monotonicMs === 'number' ? s.monotonicMs : s.timestamp);
    const baseTs = rawSamples[0] ? tsOf(rawSamples[0]) : loadStartMs;
    const timeSeries = rawSamples
      .filter((s) => typeof s.rss === 'number' && Number.isFinite(s.rss))
      .map((s) => ({
        elapsedSec: Math.round(((tsOf(s) - baseTs) / 1000) * 100) / 100,
        rssKb: Math.round(s.rss / 1024),
        pssKb: s.pssBytes !== null ? Math.round(s.pssBytes / 1024) : null,
        ussKb: s.ussBytes !== null ? Math.round(s.ussBytes / 1024) : null,
        ...(s.boundary ? { boundary: true } : {}),
      }));
    const vmHwmKb = samplerMeta.vmHwmBytes !== null ? Math.round(samplerMeta.vmHwmBytes / 1024) : null;
    const soak = analyzeSoakMemorySeries(timeSeries, { vmHwmKb, requestCount: wrkStats?.requests ?? 0, durationSec: loadDurSec });
    const observerOverhead = computeObserverOverhead({ baselineRps: baselineWrkRps, observedRps: wrkStats?.rps ?? null });
    const gc = rt === 'node'
      ? { ...parseTraceGcOutput(gcStdoutSteady + '\n' + gcStderrSteady, wrkStats?.requests ?? 0), phaseScope: 'steady_state_only' }
      : { status: METRIC_STATUS.UNSUPPORTED, reason: `GC stream unsupported on ${rt}`, totalEvents: null };
    const heapFiles = readdirSync(memDir).filter((f) => f.endsWith('.md') || f.endsWith('.heapprofile')).map((f) => join(memDir, f));

    let heaptrackArtifact = null;
    if (enableHeaptrack && hasBinary('heaptrack')) {
      const htPort = await getFreePort(LISTEN_HOST);
      const htUrl = buildScenarioUrl(scenario, htPort);
      const htBase = join(memDir, 'heaptrack-out');
      const htSrv = await startIsolatedServer({ cmd: 'heaptrack', args: ['-o', htBase, commandForRuntime(rt), ...target.baseArgs], port: htPort, pinCores: pins.serverPin });
      try {
        await runWrkLoad({ url: htUrl, scenario, connections, threads, duration: '5s', clientPin: pins.clientPin, workDir, name: 'p4-heaptrack' });
      } finally {
        try { process.kill(htSrv.child.pid, 'SIGTERM'); await SLEEP(400); } catch {}
        await killProcessGroup(htSrv.child, 1000);
      }
      const htFile = readdirSync(memDir).find((f) => f.startsWith('heaptrack-out'));
      if (htFile) heaptrackArtifact = join(memDir, htFile);
    }

    const memoryStatus = samplerMeta.pidReused
      ? METRIC_STATUS.INVALID
      : samplerMeta.status === 'failed'
        ? METRIC_STATUS.FAILED
        : !smapsAfter || smapsAfter.pssKb === null || smapsAfter.ussKb === null
          ? 'partial'
          : METRIC_STATUS.MEASURED;
    const gcStatus =
      rt !== 'node'
        ? METRIC_STATUS.UNSUPPORTED
        : (gc.malformedEvents ?? 0) > 0
          ? 'partial'
          : METRIC_STATUS.MEASURED;
    const soakStatus =
      soak?.status === 'failed' || soak?.status === 'unavailable'
        ? METRIC_STATUS.FAILED
        : soak?.horizonSatisfied === true
          ? 'measured_confirmed'
          : 'unconfirmed_short_window';
    const eventLoopStatus = eventLoop ? METRIC_STATUS.MEASURED : METRIC_STATUS.UNAVAILABLE;
    const cgroupStatus =
      cgroupMembership && !cgroupMembership.isolated
        ? 'unisolated'
        : cgroupV2?.available
          ? 'isolated_measured'
          : METRIC_STATUS.UNAVAILABLE;

    const statusReasons = [];
    if (samplerMeta.pidReused) statusReasons.push('pid_reused');
    if (samplerMeta.status === 'failed') statusReasons.push('sampler_failed');
    if (cgroupStatus === 'unisolated') statusReasons.push('unisolated_cgroup');
    if (cgroupStatus === METRIC_STATUS.UNAVAILABLE) statusReasons.push('cgroup_unavailable');
    if (memoryStatus === 'partial') statusReasons.push('smaps_pss_uss_incomplete');
    if (gcStatus === 'partial') statusReasons.push(`gc_malformed_events=${gc.malformedEvents}`);
    if (soakStatus === METRIC_STATUS.FAILED) statusReasons.push('soak_unavailable');
    if (soakStatus === 'unconfirmed_short_window') {
      statusReasons.push(`soak_short_window(${soak?.soakDurationSec ?? 0}s<${soak?.minPlateauSec ?? 120}s)`);
    }
    if (eventLoopStatus === METRIC_STATUS.UNAVAILABLE) statusReasons.push('event_loop_unavailable');

    const pass4Status = samplerMeta.pidReused
      ? 'INVALID_PID_REUSED'
      : samplerMeta.status === 'failed'
        ? 'INVALID_SAMPLER_FAILED'
        : cgroupMembership && !cgroupMembership.isolated
          ? 'UNISOLATED_CGROUP'
          : soakStatus === METRIC_STATUS.FAILED
            ? 'PARTIAL_SOAK_UNAVAILABLE'
            : soakStatus === 'unconfirmed_short_window'
              ? 'UNCONFIRMED'
              : memoryStatus === 'partial' || gcStatus === 'partial' || cgroupStatus !== 'isolated_measured'
                ? 'PARTIAL'
                : 'OK';

    return {
      status: pass4Status,
      statusReasons,
      componentStatuses: {
        memoryStatus,
        gcStatus,
        soakStatus,
        eventLoopStatus,
        cgroupStatus,
      },
      gc,
      eventLoop,
      smapsBefore,
      smapsAfter,
      vmHwmKb,
      vmHwmLimitations: VM_HWM_LIMITATIONS,
      cgroupV2,
      cgroupV2Delta,
      ancestorCpuMax,
      cgroupMembership,
      runtimeMemory,
      timeSeries,
      soak,
      observerOverhead,
      samplerMeta,
      requestsSampled: wrkStats?.requests ?? 0,
      observedRps: wrkStats?.rps ?? null,
      heapFiles,
      heaptrackArtifact,
    };
  } finally {
    await sampler?.stopAndDrain();
    await killProcessGroup(srv.child, 800);
  }
}
