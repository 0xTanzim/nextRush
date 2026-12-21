import {
  DEFAULT_POLICY_CONFIG,
  POLICY_VERSION,
  RUN_MODES,
  classifyCellValidity,
  createPolicyEngine,
  detectClockAnomalies,
} from '../core/policy.js';
import {
  readBoottimeMs,
  readCpuFreqMhz,
  readPackageTempC,
  readPowerSupplyState,
  readPsiSnapshot,
} from '../exec/host-telemetry.js';

const activeObserversByPid = new Map();

export function getObserverCountForPid(pid) {
  return activeObserversByPid.get(pid) ?? 0;
}

export function createTelemetryCoordinator({
  serverPid = null,
  intervalMs = DEFAULT_POLICY_CONFIG.tickIntervalMs,
  smapsIntervalMs = DEFAULT_POLICY_CONFIG.smapsIntervalMs,
  maxSamplesPerPhase = 2048,
  mode = RUN_MODES.DEVELOPER,
  hostRole = 'local',
  placementStrength = 'unverified',
  dedicatedHostOverride = false,
  clocks = null,
  readers = null,
} = {}) {
  const getWallMs = clocks?.wallMs ?? (() => Date.now());
  const getMonoMs = clocks?.monoMs ?? (() => performance.now());
  const getBootMs = clocks?.bootMs ?? (() => readBoottimeMs());

  const hasPid = typeof serverPid === 'number' && serverPid > 0;
  if (hasPid) {
    activeObserversByPid.set(serverPid, (activeObserversByPid.get(serverPid) ?? 0) + 1);
  }
  const observerCountAtStart = hasPid ? activeObserversByPid.get(serverPid) : 0;

  let timer = null;
  let stopped = false;
  let inFlight = null;
  let epochId = 1;
  let lastTickMono = null;
  let lastTickWall = null;
  let lastTickBoot = null;
  let lastSmapsMono = null;
  let lastPowerState = null;
  let currentPhase = null;
  let currentCell = null;
  const policySubscribers = new Set();

  const createPhaseState = (phase, meta = {}) => ({
    phase,
    meta,
    epochId,
    policyEngine: createPolicyEngine({ mode, dedicatedHostOverride }),
    wallStartMs: getWallMs(),
    monotonicStartMs: getMonoMs(),
    boottimeStartMs: getBootMs(),
    wallEndMs: null,
    monotonicEndMs: null,
    boottimeEndMs: null,
    sampleCount: 0,
    droppedTicks: 0,
    readErrors: 0,
    samplingGaps: [],
    missingSignals: new Set(),
    contaminationEvents: [],
    powerStart: null,
    powerEnd: null,
    powerTransitions: [],
    suspendGapMaxMs: null,
    suspendCrossed: false,
    wallJumpDetected: false,
    rawSamples: [],
    observerTickCpuUs: [],
    lastSmaps: null,
  });

  const pushSample = (state, sample) => {
    state.sampleCount += 1;
    state.rawSamples.push(sample);
    if (state.rawSamples.length > maxSamplesPerPhase) {
      state.rawSamples.shift();
    }
  };

  const readDefaultHostTick = () => {
    const power = readPowerSupplyState();
    let psi = null;
    let packageTempC = null;
    let cpuFreqMhz = null;
    try {
      psi = readPsiSnapshot();
    } catch {
      psi = null;
    }
    try {
      packageTempC = readPackageTempC();
    } catch {
      packageTempC = null;
    }
    try {
      cpuFreqMhz = readCpuFreqMhz();
    } catch {
      cpuFreqMhz = null;
    }
    return {
      powerState: power.status === 'measured' ? power.value : null,
      powerStatus: power.status,
      psi,
      packageTempC: packageTempC?.status === 'measured' ? packageTempC.value : null,
      cpuFreqMhz: cpuFreqMhz?.status === 'measured' ? cpuFreqMhz.value : null,
    };
  };

  async function executeSample({ forceBoundary = false } = {}) {
    const cpuStart = process.cpuUsage();
    const wallMs = getWallMs();
    const monoMs = getMonoMs();
    const bootMs = getBootMs();
    const target = currentCell ?? currentPhase;

    if (lastTickMono !== null) {
      const monoDeltaMs = monoMs - lastTickMono;
      const wallDeltaMs = wallMs - (lastTickWall ?? wallMs);
      const bootDeltaMs = bootMs !== null && lastTickBoot !== null ? bootMs - lastTickBoot : null;
      const clockRes = detectClockAnomalies({ wallDeltaMs, monoDeltaMs, bootDeltaMs });
      if (target) {
        if (clockRes.suspendGapMs !== null) {
          target.suspendGapMaxMs =
            target.suspendGapMaxMs === null
              ? clockRes.suspendGapMs
              : Math.max(target.suspendGapMaxMs, clockRes.suspendGapMs);
        }
        if (clockRes.suspendCrossed) {
          const wasSuspended = target.suspendCrossed;
          target.suspendCrossed = true;
          if (!wasSuspended) {
            target.contaminationEvents.push({
              atMonoMs: monoMs,
              signal: 'suspend_resume',
              severity: 'hard',
              reasonCode: 'SUSPEND_RESUME_CROSSED',
              policyVersion: POLICY_VERSION,
            });
          }
        }
        if (clockRes.wallJumpDetected) target.wallJumpDetected = true;
        if (monoDeltaMs > intervalMs * 2.5) {
          target.samplingGaps.push({ fromMonoMs: lastTickMono, toMonoMs: monoMs, gapMs: Math.round(monoDeltaMs) });
        }
      }
    }
    lastTickMono = monoMs;
    lastTickWall = wallMs;
    lastTickBoot = bootMs;

    let hostFacts = {};
    try {
      hostFacts = readers?.readHostTick ? await readers.readHostTick() : readDefaultHostTick();
    } catch {
      if (target) target.readErrors += 1;
      hostFacts = {};
    }

    let smaps = null;
    const shouldReadSmaps =
      Boolean(readers?.readSmaps) &&
      (forceBoundary || lastSmapsMono === null || monoMs - lastSmapsMono >= smapsIntervalMs);
    if (shouldReadSmaps) {
      try {
        smaps = await readers.readSmaps();
        lastSmapsMono = monoMs;
        if (target) target.lastSmaps = smaps;
      } catch {
        if (target) target.readErrors += 1;
      }
    }

    const powerState = hostFacts?.powerState ?? null;
    if (target) {
      if (target.powerStart === null && powerState !== null) target.powerStart = powerState;
      if (powerState !== null) target.powerEnd = powerState;
      if (lastPowerState !== null && powerState !== null && lastPowerState !== powerState) {
        const transition = `${lastPowerState}_to_${powerState}`;
        target.powerTransitions.push({ atMonoMs: monoMs, from: lastPowerState, to: powerState });
        hostFacts.batteryTransition = transition;
      }
      if (powerState === null) target.missingSignals.add('power_supply');
    }
    if (powerState !== null) lastPowerState = powerState;

    const cpuUsed = process.cpuUsage(cpuStart);
    const tickCpuUs = cpuUsed.user + cpuUsed.system;
    const sample = { wallMs, monoMs, bootMs, ...hostFacts, ...(smaps ? { smaps } : {}), tickCpuUs };
    if (target) {
      target.observerTickCpuUs.push(tickCpuUs);
      if (target.observerTickCpuUs.length > maxSamplesPerPhase) target.observerTickCpuUs.shift();
      pushSample(target, sample);
      const decision = target.policyEngine.evaluateTick({
        ...hostFacts,
        suspendCrossed: target.suspendCrossed,
      });
      if (decision.events.length > 0) {
        for (const ev of decision.events) {
          if (ev.reasonCode === 'SUSPEND_RESUME_CROSSED' && target.contaminationEvents.some((e) => e.reasonCode === 'SUSPEND_RESUME_CROSSED')) {
            continue;
          }
          target.contaminationEvents.push({ atMonoMs: monoMs, policyVersion: POLICY_VERSION, ...ev });
        }
      }
      for (const listener of policySubscribers) {
        try {
          listener(decision, sample, target.phase);
        } catch {
        }
      }
    }
    return sample;
  }

  function finalizeState(state) {
    if (!state) return null;
    state.wallEndMs = getWallMs();
    state.monotonicEndMs = getMonoMs();
    state.boottimeEndMs = getBootMs();
    const durationMs = Math.max(0, state.monotonicEndMs - state.monotonicStartMs);
    const expectedSampleCount = Math.max(1, Math.floor(durationMs / intervalMs) + 1);
    const coveragePct = Math.min(100, Math.round((state.sampleCount / expectedSampleCount) * 1000) / 10);
    const sortedCpu = [...state.observerTickCpuUs].sort((a, b) => a - b);
    const avgCpuUs = sortedCpu.length > 0 ? Math.round(sortedCpu.reduce((a, b) => a + b, 0) / sortedCpu.length) : null;
    const p99CpuUs = sortedCpu.length > 0 ? sortedCpu[Math.min(sortedCpu.length - 1, Math.floor(sortedCpu.length * 0.99))] : null;
    const maxCpuUs = sortedCpu.length > 0 ? sortedCpu[sortedCpu.length - 1] : null;

    const envelope = {
      schemaVersion: 1,
      hostRole,
      epochId: state.epochId,
      cellId: state.meta.cellId ?? null,
      frameworkId: state.meta.frameworkId ?? null,
      scenarioId: state.meta.scenarioId ?? null,
      connections: state.meta.connections ?? null,
      placementStrength,
      timing: {
        phase: state.phase,
        wallStartMs: state.wallStartMs,
        wallEndMs: state.wallEndMs,
        monotonicStartMs: state.monotonicStartMs,
        monotonicEndMs: state.monotonicEndMs,
        boottimeStartMs: state.boottimeStartMs,
        boottimeEndMs: state.boottimeEndMs,
        durationMs,
        suspendGapMaxMs: state.suspendGapMaxMs,
        suspendCrossed: state.suspendCrossed,
        wallJumpDetected: state.wallJumpDetected,
      },
      coverage: {
        sampleIntervalMs: intervalMs,
        smapsIntervalMs,
        sampleCount: state.sampleCount,
        expectedSampleCount,
        coveragePct,
        droppedTicks: state.droppedTicks,
        readErrors: state.readErrors,
        samplingGaps: state.samplingGaps,
        missingSignals: [...state.missingSignals].sort((a, b) => a.localeCompare(b)),
        observerCountForServerPid: hasPid ? observerCountAtStart : 0,
      },
      observerTickCpuUs: { avg: avgCpuUs, p99: p99CpuUs, max: maxCpuUs },
      power: { start: state.powerStart, end: state.powerEnd, transitions: state.powerTransitions },
      lastSmaps: state.lastSmaps,
      contaminationEvents: state.contaminationEvents,
      rawSamples: state.rawSamples,
    };
    envelope.validity = classifyCellValidity(envelope, { mode });
    return envelope;
  }

  return {
    serverPid,
    getObserverCount: () => (hasPid ? activeObserversByPid.get(serverPid) ?? 0 : 0),
    subscribePolicy(fn) {
      policySubscribers.add(fn);
      return () => policySubscribers.delete(fn);
    },
    beginEpoch() {
      epochId += 1;
      return epochId;
    },
    beginPhase(phase, meta = {}) {
      currentPhase = createPhaseState(phase, meta);
    },
    endPhase() {
      const result = finalizeState(currentPhase);
      currentPhase = null;
      return result;
    },
    beginCell(cellId, meta = {}) {
      currentCell = createPhaseState('measured', { ...meta, cellId });
    },
    async endCell(cellId) {
      if (!currentCell || (cellId && currentCell.meta.cellId !== cellId)) return null;
      await this.sampleNow({ forceBoundary: true });
      const result = finalizeState(currentCell);
      currentCell = null;
      return result;
    },
    start() {
      if (timer || stopped) return;
      timer = setInterval(() => {
        if (inFlight) {
          const target = currentCell ?? currentPhase;
          if (target) target.droppedTicks += 1;
          return;
        }
        inFlight = executeSample().finally(() => {
          inFlight = null;
        });
      }, intervalMs);
      timer.unref?.();
    },
    async sampleNow(opts = {}) {
      while (inFlight) await inFlight;
      inFlight = executeSample(opts).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    async stopAndDrain({ boundary = false } = {}) {
      if (stopped) return;
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (inFlight) await inFlight;
      if (boundary && (currentCell || currentPhase)) {
        await executeSample({ forceBoundary: true });
      }
      if (hasPid) {
        const next = (activeObserversByPid.get(serverPid) ?? 1) - 1;
        if (next <= 0) activeObserversByPid.delete(serverPid);
        else activeObserversByPid.set(serverPid, next);
      }
    },
  };
}
