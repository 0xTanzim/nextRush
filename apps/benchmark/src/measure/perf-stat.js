import { logWarn } from '../core/logging.js';
import { hasBinary } from '../core/binary.js';
import { computeEffectiveGhz } from '../exec/host-telemetry.js';
import { appendTail, spawnDetached } from '../exec/process-supervisor.js';

export const MIN_PMU_MUX_PCT = 90;

export const PMU_GROUP_MUX_THRESHOLDS = Object.freeze({
  CORE: 95,
  TMA_L1_SPLIT: 95,
  TMA_L1_SPLIT_A: 95,
  TMA_L1_SPLIT_B: 95,
  CACHE_SPLIT: 90,
  CACHE_SPLIT_A: 90,
  CACHE_SPLIT_B: 90,
  FRONTEND_SPLIT: 80,
  FRONTEND_SPLIT_A: 80,
  FRONTEND_SPLIT_B: 80,
  DEFAULT: MIN_PMU_MUX_PCT,
});

export const PMU_GROUP_REQUIRED_EVENTS = Object.freeze({
  CORE: Object.freeze(['task-clock', 'cycles', 'instructions', 'branches', 'branch-misses', 'context-switches', 'cpu-migrations', 'page-faults']),
  CACHE_SPLIT_A: Object.freeze(['cache-references', 'cache-misses', 'LLC-load-misses']),
  CACHE_SPLIT_B: Object.freeze(['L1-dcache-load-misses', 'L1-icache-load-misses', 'dTLB-load-misses']),
  TMA_L1_SPLIT_A: Object.freeze(['cpu_clk_unhalted.thread', 'uops_issued.any', 'uops_retired.retire_slots']),
  TMA_L1_SPLIT_B: Object.freeze(['cpu_clk_unhalted.thread', 'idq_uops_not_delivered.core', 'int_misc.recovery_cycles']),
  FRONTEND_SPLIT_A: Object.freeze(['itlb-load-misses', 'cycle_activity.stalls_l3_miss', 'frontend_retired.l1i_miss']),
  FRONTEND_SPLIT_B: Object.freeze(['frontend_retired.dsb_miss']),
});

export const CORE_PERF_EVENTS =
  'task-clock:u,cycles:u,instructions:u,branches:u,branch-misses:u,context-switches:u,cpu-migrations:u,page-faults:u';

export const CACHE_PERF_EVENTS =
  'cache-references:u,cache-misses:u,L1-dcache-load-misses:u,L1-icache-load-misses:u,dTLB-load-misses:u,LLC-load-misses:u';

export const CACHE_PART_A_EVENTS =
  'cache-references:u,cache-misses:u,LLC-load-misses:u';

export const CACHE_PART_B_EVENTS =
  'L1-dcache-load-misses:u,L1-icache-load-misses:u,dTLB-load-misses:u';

export const FRONTEND_PERF_EVENTS =
  'itlb-load-misses:u,cycle_activity.stalls_l3_miss:u,frontend_retired.l1i_miss:u,frontend_retired.dsb_miss:u';

export const FRONTEND_PART_A_EVENTS =
  'itlb-load-misses:u,cycle_activity.stalls_l3_miss:u,frontend_retired.l1i_miss:u';

export const FRONTEND_PART_B_EVENTS =
  'frontend_retired.dsb_miss:u';

export const DEFAULT_PERF_EVENTS =
  'task-clock:u,cycles:u,instructions:u,cache-references:u,cache-misses:u,branches:u,branch-misses:u,context-switches:u,page-faults:u';

export const EXTENDED_PERF_EVENTS =
  `${DEFAULT_PERF_EVENTS},L1-dcache-load-misses:u,L1-icache-load-misses:u,dTLB-load-misses:u,LLC-load-misses:u`;

export const TMA_L1_PERF_EVENTS =
  'cpu_clk_unhalted.thread:u,uops_issued.any:u,uops_retired.retire_slots:u,idq_uops_not_delivered.core:u,int_misc.recovery_cycles:u';

export const TMA_L1_PART_A_EVENTS =
  'cpu_clk_unhalted.thread:u,uops_issued.any:u,uops_retired.retire_slots:u';

export const TMA_L1_PART_B_EVENTS =
  'cpu_clk_unhalted.thread:u,idq_uops_not_delivered.core:u,int_misc.recovery_cycles:u';

function computeTmaL1(counters, minMuxPct) {
  const clk = counters['cpu_clk_unhalted.thread']?.value;
  const issued = counters['uops_issued.any']?.value;
  const retired = counters['uops_retired.retire_slots']?.value;
  const notDelivered = counters['idq_uops_not_delivered.core']?.value;
  const recovery = counters['int_misc.recovery_cycles']?.value;
  if (
    clk === undefined ||
    issued === undefined ||
    retired === undefined ||
    notDelivered === undefined ||
    recovery === undefined ||
    clk <= 0
  ) {
    return null;
  }
  const totalSlots = clk * 4;
  const roundPct = (v) => Math.round((v / totalSlots) * 10000) / 100;
  const retiringPct = roundPct(retired);
  const badSpecPct = roundPct(issued - retired + 4 * recovery);
  const frontendBoundPct = roundPct(notDelivered);
  const backendBoundPct = Math.round((100 - retiringPct - badSpecPct - frontendBoundPct) * 100) / 100;
  return {
    totalSlots,
    retiringPct,
    badSpecPct,
    frontendBoundPct,
    backendBoundPct,
    minMuxPct,
  };
}

export function computeTmaL1FromParts(partA, partB) {
  const a = partA?.tmaRaw;
  const b = partB?.tmaRaw;
  if (!a || !b) return null;
  if (!a.clk || !b.clk || a.clk <= 0 || b.clk <= 0) return null;
  if (a.issued === null || a.retired === null || b.notDelivered === null || b.recovery === null) return null;
  const slotsA = a.clk * 4;
  const slotsB = b.clk * 4;
  const roundPct = (v) => Math.round(v * 10000) / 100;
  const retiringPct = roundPct(a.retired / slotsA);
  const badSpecPct = roundPct((a.issued - a.retired) / slotsA + (4 * b.recovery) / slotsB);
  const frontendBoundPct = roundPct(b.notDelivered / slotsB);
  const backendBoundPct = Math.round((100 - retiringPct - badSpecPct - frontendBoundPct) * 100) / 100;
  const muxCandidates = [partA.minMuxPct, partB.minMuxPct].filter((v) => typeof v === 'number' && Number.isFinite(v));
  const minMuxPct = muxCandidates.length > 0 ? Math.min(...muxCandidates) : null;
  return {
    totalSlots: slotsA,
    retiringPct,
    badSpecPct,
    frontendBoundPct,
    backendBoundPct,
    minMuxPct,
    split: true,
    method: 'split_composite_estimate',
    partA: {
      clk: a.clk,
      issued: a.issued,
      retired: a.retired,
      taskClockMs: partA.taskClockMs ?? null,
      requestsSampled: partA.requestsSampled ?? null,
      minMuxPct: partA.minMuxPct ?? null,
    },
    partB: {
      clk: b.clk,
      notDelivered: b.notDelivered,
      recovery: b.recovery,
      taskClockMs: partB.taskClockMs ?? null,
      requestsSampled: partB.requestsSampled ?? null,
      minMuxPct: partB.minMuxPct ?? null,
    },
  };
}

export function hasPerf() {
  return process.platform === 'linux' && hasBinary('perf');
}

function parseEventScope(rawEvent) {
  if (rawEvent.endsWith(':u')) return 'user';
  if (rawEvent.endsWith(':k')) return 'kernel';
  return 'all';
}

export function evaluateEventMuxValidity(parsed, group = 'DEFAULT', { requiredEvents = null } = {}) {
  const thresholdPct = PMU_GROUP_MUX_THRESHOLDS[group] ?? PMU_GROUP_MUX_THRESHOLDS.DEFAULT;
  const required = Array.isArray(requiredEvents)
    ? [...requiredEvents]
    : [...(PMU_GROUP_REQUIRED_EVENTS[group] ?? [])];
  const events = parsed?.events ?? {};
  const observedEvents = Object.keys(events);
  const missingEvents = required.filter((name) => !Object.hasOwn(events, name));
  const missingMuxEvents = [];
  const malformedMuxEvents = [];
  const invalidEvents = [];
  let minMuxPct = null;
  for (const [name, detail] of Object.entries(events)) {
    const mux = detail?.muxPct;
    if (mux === null || mux === undefined) {
      missingMuxEvents.push(name);
      continue;
    }
    if (typeof mux !== 'number' || !Number.isFinite(mux) || mux < 0 || mux > 100) {
      malformedMuxEvents.push(name);
      continue;
    }
    minMuxPct = minMuxPct === null ? mux : Math.min(minMuxPct, mux);
    if (mux < thresholdPct) invalidEvents.push(name);
  }
  const hasAnyEvent = observedEvents.length > 0;
  const valid =
    hasAnyEvent &&
    missingEvents.length === 0 &&
    missingMuxEvents.length === 0 &&
    malformedMuxEvents.length === 0 &&
    invalidEvents.length === 0;
  const status = !hasAnyEvent
    ? 'unavailable'
    : missingEvents.length > 0
      ? 'invalid_missing_events'
      : malformedMuxEvents.length > 0
        ? 'invalid_malformed_mux'
        : missingMuxEvents.length > 0
          ? 'invalid_missing_mux'
          : invalidEvents.length > 0
            ? 'invalid_low_mux'
            : 'valid';
  return {
    group,
    thresholdPct,
    valid,
    status,
    requiredEvents: required,
    observedEvents,
    missingEvents,
    missingMuxEvents,
    malformedMuxEvents,
    invalidEvents,
    minMuxPct,
  };
}

export function parsePerfStatCsv(csvText, totalRequests = 0) {
  const counters = {};
  const events = {};
  const muxByEvent = {};
  let minMuxPct = null;
  for (const rawLine of String(csvText || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split(',');
    if (cols.length < 3) continue;

    const rawVal = cols[0].trim();
    const unit = cols[1].trim();
    const rawEvent = cols[2].trim();
    const scope = parseEventScope(rawEvent);
    const event = rawEvent.replace(/:[uk]+$/, '');
    if (!rawVal || rawVal.startsWith('<')) continue;

    const num = Number(rawVal);
    if (!Number.isFinite(num)) continue;
    const timeRunningRaw = cols[3]?.trim();
    const timeRunningNs = timeRunningRaw && Number.isFinite(Number(timeRunningRaw)) ? Number(timeRunningRaw) : null;
    const muxRaw = cols[4]?.trim();
    const muxVal = muxRaw ? Number(muxRaw) : Number.NaN;
    const muxPct = Number.isFinite(muxVal) ? muxVal : null;
    if (muxPct !== null) {
      muxByEvent[event] = muxPct;
      minMuxPct = minMuxPct === null ? muxPct : Math.min(minMuxPct, muxPct);
    }
    const timeEnabledNs =
      timeRunningNs !== null && muxPct !== null && muxPct > 0
        ? Math.round(timeRunningNs / (muxPct / 100))
        : null;
    const rawCount = muxPct !== null && muxPct > 0 ? Math.round(num * (muxPct / 100)) : null;

    counters[event] = { value: num, unit, scope };
    events[event] = {
      rawEvent,
      scope,
      unit,
      scaledCount: num,
      rawCount,
      timeRunningNs,
      timeEnabledNs,
      muxPct,
    };
  }

  const cycles = counters.cycles?.value ?? null;
  const cyclesScope = counters.cycles?.scope ?? null;
  const taskClockMs = counters['task-clock']?.value ?? null;
  const taskClockScope = counters['task-clock']?.scope ?? null;
  const instructions = counters.instructions?.value ?? null;
  const cacheRefs = counters['cache-references']?.value ?? null;
  const cacheMisses = counters['cache-misses']?.value ?? null;
  const branches = counters.branches?.value ?? null;
  const branchMisses = counters['branch-misses']?.value ?? null;

  const ipc = cycles && instructions ? Math.round((instructions / cycles) * 100) / 100 : null;
  const cacheMissPct = cacheRefs && cacheMisses ? Math.round((cacheMisses / cacheRefs) * 10000) / 100 : null;
  const branchMissPct = branches && branchMisses ? Math.round((branchMisses / branches) * 10000) / 100 : null;

  const l1dLoadMisses = counters['L1-dcache-load-misses']?.value ?? null;
  const l1iLoadMisses = counters['L1-icache-load-misses']?.value ?? null;
  const dtlbLoadMisses = counters['dTLB-load-misses']?.value ?? null;
  const llcLoadMisses = counters['LLC-load-misses']?.value ?? null;

  const perReq = (val) => (totalRequests > 0 && val !== null ? Math.round(val / totalRequests) : null);
  const cyclesPerReq = perReq(cycles);
  const userEffectiveGhz = computeEffectiveGhz(
    cycles,
    taskClockMs,
    cyclesScope ?? 'user',
    taskClockScope ?? 'user'
  );

  return {
    taskClockMs,
    taskClockScope,
    cycles,
    cyclesScope,
    instructions,
    ipc,
    userEffectiveGhz,
    cacheReferences: cacheRefs,
    cacheMisses,
    cacheMissPct,
    branches,
    branchMisses,
    branchMissPct,
    contextSwitches: counters['context-switches']?.value ?? null,
    cpuMigrations: counters['cpu-migrations']?.value ?? null,
    pageFaults: counters['page-faults']?.value ?? null,
    l1dLoadMisses,
    l1iLoadMisses,
    dtlbLoadMisses,
    llcLoadMisses,
    l1dLoadMissesPerReq: perReq(l1dLoadMisses),
    l1iLoadMissesPerReq: perReq(l1iLoadMisses),
    dtlbLoadMissesPerReq: perReq(dtlbLoadMisses),
    llcLoadMissesPerReq: perReq(llcLoadMisses),
    cyclesPerReq,
    userCyclesPerReq: cyclesScope === 'user' ? cyclesPerReq : null,
    kernelCyclesPerReq: cyclesScope === 'kernel' ? cyclesPerReq : null,
    totalCyclesPerReq: cyclesScope === 'all' ? cyclesPerReq : null,
    instructionsPerReq: perReq(instructions),
    minMuxPct,
    muxByEvent,
    events,
    hasMuxWarning: minMuxPct !== null && minMuxPct < MIN_PMU_MUX_PCT,
    tma: computeTmaL1(counters, minMuxPct),
    tmaRaw: {
      clk: counters['cpu_clk_unhalted.thread']?.value ?? null,
      issued: counters['uops_issued.any']?.value ?? null,
      retired: counters['uops_retired.retire_slots']?.value ?? null,
      notDelivered: counters['idq_uops_not_delivered.core']?.value ?? null,
      recovery: counters['int_misc.recovery_cycles']?.value ?? null,
    },
  };
}

export function startPerfStat(pid, { events = DEFAULT_PERF_EVENTS } = {}) {
  if (!hasPerf()) {
    return {
      active: false,
      stop: async () => null,
    };
  }

  let stderr = '';
  let exited = false;
  let stopped = false;
  const child = spawnDetached('perf', ['stat', '-p', String(pid), '-x', ',', '-e', events], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', (d) => {
    stderr = appendTail(stderr, d.toString(), 32_768);
  });
  child.once('exit', () => {
    exited = true;
  });

  return {
    active: true,
    async stop(totalRequests = 0) {
      if (stopped) return null;
      stopped = true;
      if (!exited) {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
            }
            resolve();
          }, 1000);
          timer.unref?.();
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
          try {
            child.kill('SIGINT');
          } catch {
            clearTimeout(timer);
            resolve();
          }
        });
      }

      if (stderr.includes('perf_event_paranoid') || stderr.includes('Permission error')) {
        logWarn('perf stat skipped: kernel permissions prevented attaching to target PID.');
        return null;
      }

      const parsed = parsePerfStatCsv(stderr, totalRequests);
      if (parsed.taskClockMs === null && parsed.cycles === null && parsed.instructions === null) {
        return null;
      }
      return parsed;
    },
  };
}
