import { LISTEN_HOST } from '../../catalog/constants.js';
import { hasBinary } from '../../src/core/binary.js';
import { hasOha } from '../../src/drivers/oha.js';
import { getFreePort, killProcessGroup } from '../../src/exec/process-supervisor.js';
import { expandCpuList } from '../../src/exec/system.js';
import { startInterferenceWindow } from '../../src/measure/cpu-busy.js';
import {
  CACHE_PART_A_EVENTS,
  CACHE_PART_B_EVENTS,
  CORE_PERF_EVENTS,
  FRONTEND_PART_A_EVENTS,
  FRONTEND_PART_B_EVENTS,
  TMA_L1_PART_A_EVENTS,
  TMA_L1_PART_B_EVENTS,
  computeTmaL1FromParts,
  evaluateEventMuxValidity,
  hasPerf,
  startPerfStat,
} from '../../src/measure/perf-stat.js';
import { runOhaLoad, runWrkLoad } from '../../src/measure/xray-load-runner.js';
import { buildScenarioUrl, commandForRuntime, startIsolatedServer } from './target-launch.mjs';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

async function runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents, tag, rate = null }) {
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
  const srv = await startIsolatedServer({ cmd: commandForRuntime(rt), args: target.baseArgs, port, pinCores: pins.serverPin });
  let perfHandle = null;
  let win = null;

  try {
    if (hasBinary('wrk')) {
      await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: `${tag}-warmup` });
    } else if (hasOha()) {
      await runOhaLoad({ url, scenario, connections, threads, duration: warmup, rate, clientPin: pins.clientPin });
    }
    const eventsArg = Array.isArray(perfEvents) ? perfEvents.join(',') : String(perfEvents);
    perfHandle = startPerfStat(srv.child.pid, { events: eventsArg });
    await SLEEP(200);

    win = clientCpus.length > 0 ? startInterferenceWindow({
      clientCpus,
      clientSiblingCpus: pins.clientSiblingCpus ?? [],
      serverCpus: pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []),
      serverSiblingCpus: pins.serverSiblingCpus ?? [],
      osCpus: pins.osCpus ?? [],
    }) : null;
    const loadStats = hasOha()
      ? await runOhaLoad({ url, scenario, connections, threads, duration: diagDuration, rate, clientPin: pins.clientPin })
      : await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: `${tag}-wrk` });
    const interference = win?.stop() ?? null;
    win = null;

    const parsed = perfHandle?.active ? await perfHandle.stop(loadStats.requests || 0) : null;
    perfHandle = null;
    if (!parsed) {
      return { status: 'BLOCKED', reason: 'perf stat returned no parseable counters' };
    }
    const requestsSampled = loadStats.requests || 0;
    if (requestsSampled <= 0) {
      return { status: 'INVALID_NO_REQUESTS', reason: 'workload sampled 0 requests during PMU window', requestsSampled: 0 };
    }
    return {
      status: 'OK',
      ...parsed,
      requestsSampled,
      clientCpuPct: interference?.clientCpuPct ?? null,
      clientMaxSingleCpuPct: interference?.clientMaxSingleCpuPct ?? null,
      clientSiblingNoisePct: interference?.clientSiblingNoisePct ?? null,
      clientSiblingPeakPct: interference?.clientSiblingPeakPct ?? null,
      serverCpuPct: interference?.serverCpuPct ?? null,
      serverSiblingNoisePct: interference?.serverSiblingNoisePct ?? null,
      serverSiblingPeakPct: interference?.serverSiblingPeakPct ?? null,
    };
  } finally {
    win?.stop();
    if (perfHandle?.active) {
      try {
        await perfHandle.stop(0);
      } catch {
      }
    }
    await killProcessGroup(srv.child, 800);
  }
}

export async function runPass2Pmu({
  target,
  rt,
  scenario,
  connections,
  threads,
  warmup,
  diagDuration,
  pins,
  workDir,
  extendedPmu = false,
  enableTma = false,
  frontendPmu = false,
  offeredRate = null,
}) {
  if (!hasPerf()) return { status: 'UNAVAILABLE', reason: 'perf binary not available on this platform' };
  const base = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: CORE_PERF_EVENTS, tag: 'p2-core', rate: offeredRate });
  if (base.status !== 'OK') return base;
  let overallMinMux = base.minMuxPct;
  const mergeMux = (val) => {
    if (typeof val === 'number') overallMinMux = overallMinMux === null ? val : Math.min(overallMinMux, val);
  };
  if (extendedPmu) {
    const cacheA = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: CACHE_PART_A_EVENTS, tag: 'p2-cache-a', rate: offeredRate });
    const cacheB = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: CACHE_PART_B_EVENTS, tag: 'p2-cache-b', rate: offeredRate });
    if (cacheA.status === 'OK') {
      base.cacheReferences = cacheA.cacheReferences;
      base.cacheMisses = cacheA.cacheMisses;
      base.cacheMissPct = cacheA.cacheMissPct;
      base.llcLoadMisses = cacheA.llcLoadMisses;
      base.llcLoadMissesPerReq = cacheA.llcLoadMissesPerReq;
      mergeMux(cacheA.minMuxPct);
    }
    if (cacheB.status === 'OK') {
      base.l1dLoadMisses = cacheB.l1dLoadMisses;
      base.l1iLoadMisses = cacheB.l1iLoadMisses;
      base.dtlbLoadMisses = cacheB.dtlbLoadMisses;
      base.l1dLoadMissesPerReq = cacheB.l1dLoadMissesPerReq;
      base.l1iLoadMissesPerReq = cacheB.l1iLoadMissesPerReq;
      base.dtlbLoadMissesPerReq = cacheB.dtlbLoadMissesPerReq;
      mergeMux(cacheB.minMuxPct);
    }
    base.cacheMuxValidity = {
      partA: cacheA.status === 'OK' ? evaluateEventMuxValidity(cacheA, 'CACHE_SPLIT_A') : null,
      partB: cacheB.status === 'OK' ? evaluateEventMuxValidity(cacheB, 'CACHE_SPLIT_B') : null,
    };
    const cacheMuxes = [cacheA.status === 'OK' ? cacheA.minMuxPct : null, cacheB.status === 'OK' ? cacheB.minMuxPct : null].filter((v) => typeof v === 'number');
    if (cacheMuxes.length > 0) base.cacheMinMuxPct = Math.min(...cacheMuxes);
  }
  if (enableTma) {
    const tmaA = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: TMA_L1_PART_A_EVENTS, tag: 'p2-tma-a', rate: offeredRate });
    const tmaB = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: TMA_L1_PART_B_EVENTS, tag: 'p2-tma-b', rate: offeredRate });
    base.tmaMuxValidity = {
      partA: tmaA.status === 'OK' ? evaluateEventMuxValidity(tmaA, 'TMA_L1_SPLIT_A') : null,
      partB: tmaB.status === 'OK' ? evaluateEventMuxValidity(tmaB, 'TMA_L1_SPLIT_B') : null,
    };
    if (tmaA.status === 'OK' && tmaB.status === 'OK') {
      base.tma = computeTmaL1FromParts(tmaA, tmaB);
      base.tmaStatus = base.tma ? 'OK' : 'PARTIAL';
      mergeMux(tmaA.minMuxPct);
      mergeMux(tmaB.minMuxPct);
    } else {
      base.tma = null;
      base.tmaStatus = tmaA.status !== 'OK' ? tmaA.status : tmaB.status;
    }
  }
  if (frontendPmu) {
    const feA = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: FRONTEND_PART_A_EVENTS, tag: 'p2-fe-a', rate: offeredRate });
    const feB = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: FRONTEND_PART_B_EVENTS, tag: 'p2-fe-b', rate: offeredRate });
    base.frontendStatus = feA.status === 'OK' && feB.status === 'OK' ? 'OK' : feA.status !== 'OK' ? feA.status : feB.status;
    base.frontendMuxValidity = {
      partA: feA.status === 'OK' ? evaluateEventMuxValidity(feA, 'FRONTEND_SPLIT_A') : null,
      partB: feB.status === 'OK' ? evaluateEventMuxValidity(feB, 'FRONTEND_SPLIT_B') : null,
    };
    const feMuxes = [];
    const feCounters = {};
    const feMuxByEvent = {};
    const feRequestsSampled = { partA: null, partB: null };
    if (feA.status === 'OK') {
      Object.assign(feCounters, feA.events);
      Object.assign(feMuxByEvent, feA.muxByEvent);
      feRequestsSampled.partA = typeof feA.requestsSampled === 'number' ? feA.requestsSampled : null;
      if (typeof feA.minMuxPct === 'number') { feMuxes.push(feA.minMuxPct); mergeMux(feA.minMuxPct); }
    }
    if (feB.status === 'OK') {
      Object.assign(feCounters, feB.events);
      Object.assign(feMuxByEvent, feB.muxByEvent);
      feRequestsSampled.partB = typeof feB.requestsSampled === 'number' ? feB.requestsSampled : null;
      if (typeof feB.minMuxPct === 'number') { feMuxes.push(feB.minMuxPct); mergeMux(feB.minMuxPct); }
    }
    if (feMuxes.length > 0) base.frontendMinMuxPct = Math.min(...feMuxes);
    if (Object.keys(feCounters).length > 0) {
      base.frontendCounters = feCounters;
      base.frontendRequestsSampled = feRequestsSampled;
    }
    if (Object.keys(feMuxByEvent).length > 0) base.frontendMuxByEvent = feMuxByEvent;
  }
  base.minMuxPct = overallMinMux;
  base.muxValidity = {
    core: evaluateEventMuxValidity(base, 'CORE'),
    ...(base.cacheMuxValidity ? { cache: base.cacheMuxValidity } : {}),
    ...(base.tmaMuxValidity ? { tma: base.tmaMuxValidity } : {}),
    ...(base.frontendMuxValidity ? { frontend: base.frontendMuxValidity } : {}),
  };
  base.hasMuxWarning = [
    base.muxValidity.core,
    base.muxValidity.cache?.partA,
    base.muxValidity.cache?.partB,
    base.muxValidity.tma?.partA,
    base.muxValidity.tma?.partB,
    base.muxValidity.frontend?.partA,
    base.muxValidity.frontend?.partB,
  ].some((g) => g && g.valid !== true);
  if (base.muxValidity.core?.valid !== true) {
    base.status = 'INVALID_MUX';
    base.ipc = null;
    base.cyclesPerReq = null;
    base.userCyclesPerReq = null;
    base.kernelCyclesPerReq = null;
    base.totalCyclesPerReq = null;
    base.userEffectiveGhz = null;
    base.instructionsPerReq = null;
    base.branchMissPct = null;
  } else if (base.hasMuxWarning) {
    base.status = 'PARTIAL';
  }
  if (base.cacheMuxValidity?.partA && base.cacheMuxValidity.partA.valid !== true) {
    base.cacheMissPct = null;
    base.llcLoadMissesPerReq = null;
  }
  if (base.cacheMuxValidity?.partB && base.cacheMuxValidity.partB.valid !== true) {
    base.l1dLoadMissesPerReq = null;
    base.l1iLoadMissesPerReq = null;
    base.dtlbLoadMissesPerReq = null;
  }
  if (
    (base.tmaMuxValidity?.partA && base.tmaMuxValidity.partA.valid !== true) ||
    (base.tmaMuxValidity?.partB && base.tmaMuxValidity.partB.valid !== true)
  ) {
    base.tma = null;
    base.tmaStatus = 'INVALID_MUX';
  }
  if (
    (base.frontendMuxValidity?.partA && base.frontendMuxValidity.partA.valid !== true) ||
    (base.frontendMuxValidity?.partB && base.frontendMuxValidity.partB.valid !== true)
  ) {
    base.frontendStatus = 'INVALID_MUX';
    base.frontendCounters = null;
  }
  return base;
}
