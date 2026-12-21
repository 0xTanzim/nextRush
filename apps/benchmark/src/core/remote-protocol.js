import { CELL_STATUS, DEFAULT_POLICY_CONFIG, POLICY_VERSION, RUN_MODES } from './policy.js';

export const REMOTE_AGENT_SCHEMA_V2 = 'nextrush-remote-agent/v2';
export const REMOTE_LEASE_TTL_MS = 30_000;
export const REMOTE_HEARTBEAT_INTERVAL_MS = 10_000;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeClockSync(samples = []) {
  const valid = samples.filter(
    (s) =>
      s &&
      Number.isFinite(s.t1) &&
      Number.isFinite(s.t2) &&
      Number.isFinite(s.t3) &&
      Number.isFinite(s.t4)
  );
  if (valid.length === 0) {
    return {
      method: 'ntp_4ts_median',
      sampleCount: 0,
      offsetMs: null,
      rttMs: null,
      uncertaintyMs: null,
    };
  }
  const offsets = valid.map((s) => ((s.t2 - s.t1) + (s.t3 - s.t4)) / 2);
  const rtts = valid.map((s) => Math.max(0, (s.t4 - s.t1) - (s.t3 - s.t2)));
  const rttMs = Math.round(median(rtts) * 100) / 100;
  return {
    method: 'ntp_4ts_median',
    sampleCount: valid.length,
    offsetMs: Math.round(median(offsets) * 100) / 100,
    rttMs,
    uncertaintyMs: Math.round((rttMs / 2) * 100) / 100,
  };
}

export function combineRemoteCellEvidence(
  clientCell,
  serverCell,
  {
    mode = RUN_MODES.CONTROLLED,
    clockSync = null,
    serverBootIdChanged = false,
    maxClockUncertaintyMs = DEFAULT_POLICY_CONFIG.maxClockUncertaintyMs,
  } = {}
) {
  const reasonCodes = [];
  if (serverBootIdChanged) {
    return {
      protocolVersion: REMOTE_AGENT_SCHEMA_V2,
      policyVersion: POLICY_VERSION,
      status: CELL_STATUS.INVALID_CONTAMINATED,
      reasonCodes: ['REMOTE_AGENT_RESTARTED'],
    };
  }
  if (!serverCell || typeof serverCell !== 'object') {
    return {
      protocolVersion: REMOTE_AGENT_SCHEMA_V2,
      policyVersion: POLICY_VERSION,
      status: CELL_STATUS.INCOMPLETE,
      reasonCodes: ['REMOTE_SERVER_EVIDENCE_MISSING'],
    };
  }

  const clientStatus = clientCell?.validity?.status ?? CELL_STATUS.INCOMPLETE;
  const serverStatus = serverCell?.validity?.status ?? CELL_STATUS.INCOMPLETE;

  if (clientStatus === CELL_STATUS.INVALID_CONTAMINATED) {
    reasonCodes.push('REMOTE_CLIENT_CONTAMINATED', ...(clientCell?.validity?.reasonCodes ?? []));
  }
  if (serverStatus === CELL_STATUS.INVALID_CONTAMINATED) {
    reasonCodes.push('REMOTE_SERVER_CONTAMINATED', ...(serverCell?.validity?.reasonCodes ?? []));
  }
  if (reasonCodes.length > 0) {
    return {
      protocolVersion: REMOTE_AGENT_SCHEMA_V2,
      policyVersion: POLICY_VERSION,
      status: CELL_STATUS.INVALID_CONTAMINATED,
      reasonCodes: [...new Set(reasonCodes)],
    };
  }

  if (clientStatus === CELL_STATUS.INCOMPLETE || serverStatus === CELL_STATUS.INCOMPLETE) {
    return {
      protocolVersion: REMOTE_AGENT_SCHEMA_V2,
      policyVersion: POLICY_VERSION,
      status: CELL_STATUS.INCOMPLETE,
      reasonCodes: [
        ...(clientStatus === CELL_STATUS.INCOMPLETE ? ['REMOTE_CLIENT_EVIDENCE_MISSING'] : []),
        ...(serverStatus === CELL_STATUS.INCOMPLETE ? ['REMOTE_SERVER_EVIDENCE_MISSING'] : []),
      ],
    };
  }

  const uncertaintyMs = clockSync?.uncertaintyMs;
  if (typeof uncertaintyMs === 'number' && Number.isFinite(uncertaintyMs) && uncertaintyMs > maxClockUncertaintyMs) {
    return {
      protocolVersion: REMOTE_AGENT_SCHEMA_V2,
      policyVersion: POLICY_VERSION,
      status: CELL_STATUS.DIAGNOSTIC_ONLY,
      reasonCodes: ['REMOTE_CLOCK_UNCERTAINTY_HIGH'],
    };
  }

  return {
    protocolVersion: REMOTE_AGENT_SCHEMA_V2,
    policyVersion: POLICY_VERSION,
    status: mode === RUN_MODES.CONTROLLED ? CELL_STATUS.VALID : CELL_STATUS.DIAGNOSTIC_ONLY,
    reasonCodes: [],
  };
}
