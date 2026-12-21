export const POLICY_VERSION = '1.0.0';
export const MIN_SAMPLE_COVERAGE_PCT = 80;

export const RUN_MODES = Object.freeze({
  DEVELOPER: 'developer',
  CONTROLLED: 'controlled',
});

export const EVIDENCE_TIERS = Object.freeze({
  PUBLISHABLE: 'PUBLISHABLE',
  VERDICT_ELIGIBLE: 'VERDICT_ELIGIBLE',
  DIAGNOSTIC_ONLY: 'DIAGNOSTIC_ONLY',
  SMOKE_ONLY: 'SMOKE_ONLY',
  INVALID: 'INVALID',
  INCOMPARABLE: 'INCOMPARABLE',
});

export const CELL_STATUS = Object.freeze({
  VALID: 'VALID',
  INVALID_CONTAMINATED: 'INVALID_CONTAMINATED',
  DIAGNOSTIC_ONLY: 'DIAGNOSTIC_ONLY',
  INCOMPLETE: 'INCOMPLETE',
  UNSUPPORTED: 'UNSUPPORTED',
  FAILED: 'FAILED',
});

export const PLACEMENT_STRENGTH = Object.freeze({
  UNVERIFIED: 'unverified',
  AFFINITY_ONLY: 'affinity_only',
  CGROUP_CONTAINED: 'cgroup_contained',
  ISOLATED_VERIFIED: 'isolated_verified',
});

export const POLICY_ACTIONS = Object.freeze({
  CONTINUE: 'CONTINUE',
  WARN: 'WARN',
  YIELD_AFTER_CELL: 'YIELD_AFTER_CELL',
  ABORT_CELL: 'ABORT_CELL',
  RESUME_REQUIRES_WARMUP: 'RESUME_REQUIRES_WARMUP',
  ABORT_RUN: 'ABORT_RUN',
});

export const RUN_STATES = Object.freeze({
  INIT: 'INIT',
  PREFLIGHT: 'PREFLIGHT',
  LEASE_ACQUIRED: 'LEASE_ACQUIRED',
  RESOURCE_PLAN_VERIFIED: 'RESOURCE_PLAN_VERIFIED',
  WARMUP: 'WARMUP',
  CELL_READY: 'CELL_READY',
  CELL_RUNNING: 'CELL_RUNNING',
  CELL_FINALISING: 'CELL_FINALISING',
  CELL_VALID: 'CELL_VALID',
  CELL_INVALID: 'CELL_INVALID',
  CELL_DIAGNOSTIC: 'CELL_DIAGNOSTIC',
  YIELD_OR_COOLDOWN: 'YIELD_OR_COOLDOWN',
  INTERRUPTED: 'INTERRUPTED',
  RECOVERY_CHECK: 'RECOVERY_CHECK',
  RESUME_WITH_NEW_EPOCH: 'RESUME_WITH_NEW_EPOCH',
  FINALISING: 'FINALISING',
  COMPLETED: 'COMPLETED',
  ABORTED: 'ABORTED',
  CLEANUP_UNVERIFIED: 'CLEANUP_UNVERIFIED',
});

export const SCOPE_UNIT_REGEX =
  /^nextrush-bench-[a-zA-Z0-9._-]+-(server|driver|observer|watchdog)-[a-zA-Z0-9._-]+\.scope$/;

const ALLOWED_ROLES = new Set(['server', 'driver', 'observer', 'watchdog']);

function sanitizeScopeToken(value) {
  return String(value ?? 'run')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'run';
}

export function buildScopeUnitName(runId, role, seqOrPid) {
  if (!ALLOWED_ROLES.has(role)) {
    throw new TypeError(`Invalid benchmark scope role: ${JSON.stringify(role)}`);
  }
  const safeRunId = sanitizeScopeToken(runId);
  const safeSuffix = sanitizeScopeToken(seqOrPid);
  return `nextrush-bench-${safeRunId}-${role}-${safeSuffix}.scope`;
}

export const DEFAULT_POLICY_CONFIG = Object.freeze({
  policyVersion: POLICY_VERSION,
  tickIntervalMs: 500,
  smapsIntervalMs: 2000,
  suspendThresholdMs: 2000,
  wallJumpThresholdMs: 5000,
  maxClockUncertaintyMs: 250,
  attributionJitterTolerancePct: 2.0,
  minCoveragePct: MIN_SAMPLE_COVERAGE_PCT,
  developer: Object.freeze({
    yield: Object.freeze({
      clientForeignCpuCores: Object.freeze({ warn: 0.5, yield: 1.0, abort: 2.0, ticks: 6 }),
      serverForeignCpuCores: Object.freeze({ warn: 0.25, yield: 0.5, abort: 1.0, ticks: 6 }),
      siblingNoisePct: Object.freeze({ warn: 15, yield: 30, ticks: 6 }),
      psiCpuSomePct: Object.freeze({ warn: 10, yield: 25, ticks: 6 }),
      psiMemorySomePct: Object.freeze({ warn: 5, yield: 15, ticks: 6 }),
      psiIoSomePct: Object.freeze({ warn: 10, yield: 25, ticks: 6 }),
      packageTempC: Object.freeze({ warn: 85, abort: 95, ticks: 2 }),
    }),
    resumeHysteresis: Object.freeze({ ratio: 0.5, quietTicks: 12 }),
    yieldTimeoutMs: 180_000,
    maxCellRetries: 0,
    batteryTransition: 'WARN_DIAGNOSTIC',
    suspendResume: 'ABORT_CELL_NEW_EPOCH',
    cgroupWeights: Object.freeze({ cpuWeight: 20, ioWeight: 20, cpuMax: null }),
  }),
  controlled: Object.freeze({
    invalidate: Object.freeze({
      driverSelfCpuPctOfAssigned: Object.freeze({ limit: 70, singleCoreLimit: 90, ticks: 4 }),
      clientForeignCpuCores: Object.freeze({ limit: 0.25, ticks: 4 }),
      serverForeignCpuCores: Object.freeze({ limit: 0.25, ticks: 4 }),
      siblingNoisePct: Object.freeze({ limit: 15, ticks: 4 }),
      psiCpuSomePct: Object.freeze({ limit: 5, ticks: 4 }),
      psiMemorySomePct: Object.freeze({ limit: 2, ticks: 4 }),
      psiIoSomePct: Object.freeze({ limit: 5, ticks: 4 }),
      packageTempC: Object.freeze({ limit: 85, ticks: 2 }),
    }),
    maxCellRetries: 0,
    batteryTransition: 'INVALIDATE_CELL',
    suspendResume: 'INVALIDATE_CELL_NEW_EPOCH',
    cgroupWeights: Object.freeze({ cpuWeight: null, ioWeight: null, cpuMax: null }),
  }),
});

export const OBSERVER_OVERHEAD_BUDGET = Object.freeze({
  maxObserverCpuPctOfOneCore: 1.0,
  maxObserverTickP99PctOfOneCore: 3.0,
  maxRpsDropPct: 1.5,
  maxRpsDropCiHighPct: 2.0,
  maxP99DeltaPct: 3.0,
  maxP99DeltaMs: 0.1,
  maxIncrementalHeapMb: 5,
  maxDroppedTickPct: 2.0,
});

export const ALLOWED_RUN_TRANSITIONS = Object.freeze({
  [RUN_STATES.INIT]: [RUN_STATES.PREFLIGHT, RUN_STATES.ABORTED],
  [RUN_STATES.PREFLIGHT]: [RUN_STATES.LEASE_ACQUIRED, RUN_STATES.ABORTED],
  [RUN_STATES.LEASE_ACQUIRED]: [RUN_STATES.RESOURCE_PLAN_VERIFIED, RUN_STATES.FINALISING, RUN_STATES.ABORTED],
  [RUN_STATES.RESOURCE_PLAN_VERIFIED]: [RUN_STATES.WARMUP, RUN_STATES.FINALISING, RUN_STATES.ABORTED],
  [RUN_STATES.WARMUP]: [RUN_STATES.CELL_READY, RUN_STATES.YIELD_OR_COOLDOWN, RUN_STATES.INTERRUPTED, RUN_STATES.FINALISING],
  [RUN_STATES.CELL_READY]: [RUN_STATES.CELL_RUNNING, RUN_STATES.YIELD_OR_COOLDOWN, RUN_STATES.INTERRUPTED, RUN_STATES.FINALISING],
  [RUN_STATES.CELL_RUNNING]: [RUN_STATES.CELL_FINALISING, RUN_STATES.INTERRUPTED],
  [RUN_STATES.CELL_FINALISING]: [
    RUN_STATES.CELL_VALID,
    RUN_STATES.CELL_INVALID,
    RUN_STATES.CELL_DIAGNOSTIC,
    RUN_STATES.INTERRUPTED,
    RUN_STATES.FINALISING,
  ],
  [RUN_STATES.CELL_VALID]: [RUN_STATES.CELL_READY, RUN_STATES.YIELD_OR_COOLDOWN, RUN_STATES.FINALISING],
  [RUN_STATES.CELL_INVALID]: [RUN_STATES.CELL_READY, RUN_STATES.YIELD_OR_COOLDOWN, RUN_STATES.FINALISING],
  [RUN_STATES.CELL_DIAGNOSTIC]: [RUN_STATES.CELL_READY, RUN_STATES.YIELD_OR_COOLDOWN, RUN_STATES.FINALISING],
  [RUN_STATES.YIELD_OR_COOLDOWN]: [RUN_STATES.RECOVERY_CHECK, RUN_STATES.CELL_READY, RUN_STATES.INTERRUPTED, RUN_STATES.FINALISING],
  [RUN_STATES.INTERRUPTED]: [RUN_STATES.RECOVERY_CHECK, RUN_STATES.FINALISING],
  [RUN_STATES.RECOVERY_CHECK]: [RUN_STATES.RESUME_WITH_NEW_EPOCH, RUN_STATES.FINALISING],
  [RUN_STATES.RESUME_WITH_NEW_EPOCH]: [RUN_STATES.WARMUP, RUN_STATES.FINALISING],
  [RUN_STATES.FINALISING]: [RUN_STATES.COMPLETED, RUN_STATES.ABORTED, RUN_STATES.CLEANUP_UNVERIFIED],
  [RUN_STATES.COMPLETED]: [],
  [RUN_STATES.ABORTED]: [],
  [RUN_STATES.CLEANUP_UNVERIFIED]: [],
});

export function assertRunTransition(fromState, toState) {
  const allowed = ALLOWED_RUN_TRANSITIONS[fromState];
  if (!allowed || !allowed.includes(toState)) {
    const err = new Error(`Illegal run state transition: ${fromState} -> ${toState}`);
    err.code = 'E_ILLEGAL_TRANSITION';
    throw err;
  }
  return toState;
}

export function detectClockAnomalies({
  wallDeltaMs = null,
  monoDeltaMs = null,
  bootDeltaMs = null,
  suspendThresholdMs = DEFAULT_POLICY_CONFIG.suspendThresholdMs,
  wallJumpThresholdMs = DEFAULT_POLICY_CONFIG.wallJumpThresholdMs,
} = {}) {
  const anomalies = [];
  let suspendGapMs = null;
  let suspendCrossed = false;
  let wallJumpDetected = false;

  if (typeof bootDeltaMs === 'number' && Number.isFinite(bootDeltaMs) && typeof monoDeltaMs === 'number' && Number.isFinite(monoDeltaMs)) {
    suspendGapMs = Math.round((bootDeltaMs - monoDeltaMs) * 100) / 100;
    if (suspendGapMs > suspendThresholdMs) {
      suspendCrossed = true;
      anomalies.push({
        code: 'SUSPEND_RESUME_CROSSED',
        source: 'clock_boottime_minus_monotonic',
        deltaMs: suspendGapMs,
        thresholdMs: suspendThresholdMs,
      });
    }
  } else if (typeof wallDeltaMs === 'number' && Number.isFinite(wallDeltaMs) && typeof monoDeltaMs === 'number' && Number.isFinite(monoDeltaMs)) {
    const wallGap = Math.round((wallDeltaMs - monoDeltaMs) * 100) / 100;
    if (wallGap > wallJumpThresholdMs) {
      suspendCrossed = true;
      suspendGapMs = wallGap;
      anomalies.push({
        code: 'SUSPEND_RESUME_CROSSED',
        source: 'wall_clock_fallback_may_include_ntp_step',
        deltaMs: wallGap,
        thresholdMs: wallJumpThresholdMs,
      });
    }
  }

  if (
    !suspendCrossed &&
    typeof wallDeltaMs === 'number' &&
    Number.isFinite(wallDeltaMs) &&
    typeof monoDeltaMs === 'number' &&
    Number.isFinite(monoDeltaMs)
  ) {
    const wallDrift = Math.round(Math.abs(wallDeltaMs - monoDeltaMs) * 100) / 100;
    if (wallDrift > wallJumpThresholdMs) {
      wallJumpDetected = true;
      anomalies.push({
        code: 'WALL_CLOCK_JUMP_NTP',
        source: 'wall_minus_monotonic_without_boottime_jump',
        deltaMs: wallDrift,
        thresholdMs: wallJumpThresholdMs,
      });
    }
  }

  return { suspendGapMs, suspendCrossed, wallJumpDetected, anomalies };
}

export function createPolicyEngine({
  mode = RUN_MODES.DEVELOPER,
  dedicatedHostOverride = false,
} = {}) {
  const isControlled = mode === RUN_MODES.CONTROLLED;
  const cfg = isControlled ? DEFAULT_POLICY_CONFIG.controlled : DEFAULT_POLICY_CONFIG.developer;
  const streaks = new Map();
  let quietTicks = 0;
  let yielded = false;

  const bump = (key, hit) => {
    const next = hit ? (streaks.get(key) ?? 0) + 1 : 0;
    streaks.set(key, next);
    return next;
  };

  return {
    mode,
    policyVersion: POLICY_VERSION,
    isYielded: () => yielded,
    resetHysteresis() {
      streaks.clear();
      quietTicks = 0;
      yielded = false;
    },
    evaluateTick(facts = {}) {
      const events = [];
      let action = POLICY_ACTIONS.CONTINUE;
      const escalate = (nextAction) => {
        const rank = {
          [POLICY_ACTIONS.CONTINUE]: 0,
          [POLICY_ACTIONS.WARN]: 1,
          [POLICY_ACTIONS.YIELD_AFTER_CELL]: 2,
          [POLICY_ACTIONS.ABORT_CELL]: 3,
          [POLICY_ACTIONS.RESUME_REQUIRES_WARMUP]: 4,
          [POLICY_ACTIONS.ABORT_RUN]: 5,
        };
        if ((rank[nextAction] ?? 0) > (rank[action] ?? 0)) action = nextAction;
      };

      if (facts.suspendCrossed === true) {
        events.push({ signal: 'suspend_resume', severity: 'hard', reasonCode: 'SUSPEND_RESUME_CROSSED' });
        escalate(POLICY_ACTIONS.ABORT_CELL);
        return { action, events, policyVersion: POLICY_VERSION };
      }
      if (facts.pidReused === true) {
        events.push({ signal: 'pid_reused', severity: 'hard', reasonCode: 'PID_REUSED' });
        escalate(POLICY_ACTIONS.ABORT_RUN);
        return { action, events, policyVersion: POLICY_VERSION };
      }
      if (facts.cgroupMembershipLost === true) {
        events.push({ signal: 'cgroup_membership_lost', severity: 'hard', reasonCode: 'CGROUP_MEMBERSHIP_LOST' });
        escalate(POLICY_ACTIONS.ABORT_RUN);
        return { action, events, policyVersion: POLICY_VERSION };
      }
      if (typeof facts.packageTempC === 'number' && facts.packageTempC >= 95) {
        events.push({ signal: 'packageTempC', observed: facts.packageTempC, threshold: 95, severity: 'hard', reasonCode: 'THERMAL_CRITICAL' });
        escalate(POLICY_ACTIONS.ABORT_RUN);
        return { action, events, policyVersion: POLICY_VERSION };
      }
      if (facts.batteryTransition === 'ac_to_battery') {
        events.push({
          signal: 'power_transition',
          severity: isControlled ? 'disqualifying' : 'warning',
          reasonCode: 'POWER_AC_TO_BATTERY',
        });
        escalate(isControlled ? POLICY_ACTIONS.ABORT_CELL : POLICY_ACTIONS.WARN);
      }

      if (isControlled && !dedicatedHostOverride) {
        const inv = cfg.invalidate;
        const checks = [
          ['clientForeignCpuCores', facts.clientForeignCpuCores, inv.clientForeignCpuCores.limit, inv.clientForeignCpuCores.ticks, 'CLIENT_FOREIGN_CPU_CONTENTION'],
          ['serverForeignCpuCores', facts.serverForeignCpuCores, inv.serverForeignCpuCores.limit, inv.serverForeignCpuCores.ticks, 'SERVER_FOREIGN_CPU_CONTENTION'],
          ['clientSiblingNoisePct', facts.clientSiblingNoisePct, inv.siblingNoisePct.limit, inv.siblingNoisePct.ticks, 'CLIENT_SIBLING_CONTENTION'],
          ['serverSiblingNoisePct', facts.serverSiblingNoisePct, inv.siblingNoisePct.limit, inv.siblingNoisePct.ticks, 'SERVER_SIBLING_CONTENTION'],
          ['psiCpuSomePct', facts.psiCpuSomePct, inv.psiCpuSomePct.limit, inv.psiCpuSomePct.ticks, 'PSI_CPU_PRESSURE'],
          ['psiMemorySomePct', facts.psiMemorySomePct, inv.psiMemorySomePct.limit, inv.psiMemorySomePct.ticks, 'PSI_MEMORY_PRESSURE'],
          ['psiIoSomePct', facts.psiIoSomePct, inv.psiIoSomePct.limit, inv.psiIoSomePct.ticks, 'PSI_IO_PRESSURE'],
          ['packageTempC', facts.packageTempC, inv.packageTempC.limit, inv.packageTempC.ticks, 'THERMAL_THROTTLE_RISK'],
        ];
        for (const [key, val, limit, ticks, reasonCode] of checks) {
          const hit = typeof val === 'number' && Number.isFinite(val) && val > limit;
          const streak = bump(key, hit);
          if (hit) {
            events.push({ signal: key, observed: val, threshold: limit, severity: streak >= ticks ? 'disqualifying' : 'warning', reasonCode });
            escalate(streak >= ticks ? POLICY_ACTIONS.ABORT_CELL : POLICY_ACTIONS.WARN);
          }
        }
        return { action, events, policyVersion: POLICY_VERSION };
      }

      if (!isControlled) {
        const y = cfg.yield;
        const checks = [
          ['clientForeignCpuCores', facts.clientForeignCpuCores, y.clientForeignCpuCores, 'CLIENT_FOREIGN_CPU_CONTENTION'],
          ['serverForeignCpuCores', facts.serverForeignCpuCores, y.serverForeignCpuCores, 'SERVER_FOREIGN_CPU_CONTENTION'],
          ['clientSiblingNoisePct', facts.clientSiblingNoisePct, y.siblingNoisePct, 'CLIENT_SIBLING_CONTENTION'],
          ['serverSiblingNoisePct', facts.serverSiblingNoisePct, y.siblingNoisePct, 'SERVER_SIBLING_CONTENTION'],
          ['psiCpuSomePct', facts.psiCpuSomePct, y.psiCpuSomePct, 'PSI_CPU_PRESSURE'],
          ['psiMemorySomePct', facts.psiMemorySomePct, y.psiMemorySomePct, 'PSI_MEMORY_PRESSURE'],
          ['psiIoSomePct', facts.psiIoSomePct, y.psiIoSomePct, 'PSI_IO_PRESSURE'],
        ];
        let allQuiet = true;
        for (const [key, val, spec, reasonCode] of checks) {
          const valid = typeof val === 'number' && Number.isFinite(val);
          const hitWarn = valid && val >= spec.warn;
          const hitYield = valid && val >= spec.yield;
          const hitAbort = valid && typeof spec.abort === 'number' && val >= spec.abort;
          if (valid && val >= spec.yield * cfg.resumeHysteresis.ratio) allQuiet = false;
          const warnStreak = bump(`${key}:warn`, hitWarn);
          const yieldStreak = bump(`${key}:yield`, hitYield);
          const abortStreak = bump(`${key}:abort`, hitAbort);
          if (abortStreak >= spec.ticks) {
            events.push({ signal: key, observed: val, threshold: spec.abort, severity: 'disqualifying', reasonCode });
            yielded = true;
            escalate(POLICY_ACTIONS.ABORT_CELL);
          } else if (yieldStreak >= spec.ticks) {
            events.push({ signal: key, observed: val, threshold: spec.yield, severity: 'disqualifying', reasonCode });
            yielded = true;
            escalate(POLICY_ACTIONS.YIELD_AFTER_CELL);
          } else if (warnStreak >= 1) {
            events.push({ signal: key, observed: val, threshold: spec.warn, severity: 'warning', reasonCode });
            escalate(POLICY_ACTIONS.WARN);
          }
        }
        if (yielded) {
          quietTicks = allQuiet ? quietTicks + 1 : 0;
          if (quietTicks >= cfg.resumeHysteresis.quietTicks) {
            yielded = false;
            quietTicks = 0;
            streaks.clear();
            escalate(POLICY_ACTIONS.RESUME_REQUIRES_WARMUP);
          }
        }
      }

      return { action, events, policyVersion: POLICY_VERSION };
    },
  };
}

export function classifyCellValidity(cellEvidence, { mode = RUN_MODES.DEVELOPER } = {}) {
  const reasons = [];
  if (!cellEvidence || typeof cellEvidence !== 'object') {
    return { status: CELL_STATUS.INCOMPLETE, reasonCodes: ['MISSING_CELL_EVIDENCE'], policyVersion: POLICY_VERSION };
  }
  if (cellEvidence.timing?.suspendCrossed === true) reasons.push('SUSPEND_RESUME_CROSSED');
  const events = Array.isArray(cellEvidence.contaminationEvents) ? cellEvidence.contaminationEvents : [];
  for (const ev of events) {
    if (ev?.severity === 'disqualifying' || ev?.severity === 'hard') {
      if (ev.reasonCode) reasons.push(ev.reasonCode);
    }
  }
  const coveragePct = cellEvidence.coverage?.coveragePct;
  if (mode === RUN_MODES.CONTROLLED && (typeof coveragePct !== 'number' || coveragePct < MIN_SAMPLE_COVERAGE_PCT)) {
    reasons.push('LOW_TELEMETRY_COVERAGE');
  }
  if (mode === RUN_MODES.CONTROLLED && cellEvidence.placementStrength === PLACEMENT_STRENGTH.UNVERIFIED) {
    reasons.push('UNVERIFIED_PLACEMENT');
  }
  if (reasons.length > 0) {
    const unique = [...new Set(reasons)];
    const onlyCoverage = unique.every((r) => r === 'LOW_TELEMETRY_COVERAGE' || r === 'MISSING_CELL_EVIDENCE');
    return {
      status: onlyCoverage ? CELL_STATUS.INCOMPLETE : CELL_STATUS.INVALID_CONTAMINATED,
      reasonCodes: unique,
      policyVersion: POLICY_VERSION,
    };
  }
  if (mode === RUN_MODES.DEVELOPER) {
    return { status: CELL_STATUS.DIAGNOSTIC_ONLY, reasonCodes: [], policyVersion: POLICY_VERSION };
  }
  return { status: CELL_STATUS.VALID, reasonCodes: [], policyVersion: POLICY_VERSION };
}
