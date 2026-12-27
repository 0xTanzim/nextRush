import { deepCloneCanonical, sha256Hex } from './scenario-manifest.js';

export const ENVIRONMENT_FINGERPRINT_VERSION = 1;
export const STORED_REPORT_SCHEMA_V2 = 'nextrush-benchmark-results/v2';
export const LEGACY_REPORT_SCHEMA_V1 = 'nextrush-benchmark-results/v1';

export const REQUIRED_FINGERPRINT_FIELDS = Object.freeze([
  'tool',
  'toolVersion',
  'platform',
  'arch',
  'kernelVersion',
  'cpuModel',
  'logicalCpus',
  'physicalCoreGroups',
  'allowedCpuSet',
  'governors',
  'nodeVersion',
  'profile',
  'duration',
  'connections',
  'threads',
  'serverPinCores',
  'clientPinCores',
  'placementStrength',
  'suiteManifestHash',
  'distFingerprint',
]);

export const OPTIONAL_FINGERPRINT_FIELDS = Object.freeze([
  'bunVersion',
  'denoVersion',
  'turboDisabled',
  'powerSourceAtStart',
  'powerSourceStatus',
  'cgroupWeights',
  'hostClass',
  'gitCommit',
  'gitDirty',
  'mode',
  'experimentHash',
  'scenarioManifestHash',
  'frameworkSet',
  'policyVersion',
]);

function normalizeStringArray(values) {
  if (!Array.isArray(values)) return null;
  const filtered = values.filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim());
  if (filtered.length === 0) return null;
  return [...new Set(filtered)].sort((a, b) => a.localeCompare(b));
}

function normalizeNumberArray(values) {
  if (!Array.isArray(values)) return null;
  const filtered = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (filtered.length === 0) return null;
  return [...new Set(filtered)].sort((a, b) => a - b);
}

function normalizeCoreGroups(groups) {
  if (!Array.isArray(groups)) return null;
  const normalized = groups
    .map((group) => normalizeNumberArray(group))
    .filter((group) => Array.isArray(group) && group.length > 0)
    .sort((a, b) => a[0] - b[0]);
  return normalized.length > 0 ? normalized : null;
}

function normalizePin(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function normalizeString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function normalizeFinitePositiveInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function normalizeCgroupWeights(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cpuWeight = typeof raw.cpuWeight === 'number' && Number.isFinite(raw.cpuWeight) ? raw.cpuWeight : null;
  const ioWeight = typeof raw.ioWeight === 'number' && Number.isFinite(raw.ioWeight) ? raw.ioWeight : null;
  const cpuMax = normalizeString(raw.cpuMax);
  if (cpuWeight === null && ioWeight === null && cpuMax === null) return null;
  return { cpuWeight, ioWeight, cpuMax };
}

function isMissing(value) {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export function buildEnvironmentFingerprint(reportOrSnapshot) {
  const report = reportOrSnapshot && typeof reportOrSnapshot === 'object' ? reportOrSnapshot : {};
  const sys = report.system && typeof report.system === 'object' ? report.system : {};
  const cfg = report.configuration && typeof report.configuration === 'object' ? report.configuration : {};
  const envStart = cfg.environmentStart && typeof cfg.environmentStart === 'object' ? cfg.environmentStart : {};
  const placement = cfg.placement && typeof cfg.placement === 'object' ? cfg.placement : {};

  const required = {
    tool: normalizeString(report.tool ?? cfg.tool),
    toolVersion: normalizeString(sys.toolVersion ?? cfg.toolVersion),
    platform: normalizeString(sys.platform),
    arch: normalizeString(sys.arch),
    kernelVersion: normalizeString(sys.kernelVersion),
    cpuModel: normalizeString(sys.cpuModel),
    logicalCpus: normalizeFinitePositiveInt(sys.logicalCpus ?? sys.cpuCores),
    physicalCoreGroups: normalizeCoreGroups(sys.physicalCoreGroups ?? cfg.physicalCoreGroups),
    allowedCpuSet: normalizeNumberArray(sys.allowedCpuSet ?? cfg.allowedCpuSet),
    governors: normalizeStringArray(envStart.governors ?? sys.governors),
    nodeVersion: normalizeString(sys.nodeVersion),
    profile: normalizeString(report.profile ?? cfg.profile),
    duration: normalizeString(cfg.duration),
    connections: normalizeNumberArray(cfg.connections),
    threads: normalizeFinitePositiveInt(cfg.threads),
    serverPinCores: normalizePin(cfg.pinCores ?? sys.pinCores ?? sys.cpuPinning),
    clientPinCores: normalizePin(cfg.clientPinCores),
    placementStrength: normalizeString(cfg.placementStrength ?? placement.placementStrength),
    suiteManifestHash: normalizeString(cfg.suiteManifest?.suiteHash ?? sys.suiteManifestHash),
    distFingerprint: normalizeString(cfg.buildFreshness?.fingerprint ?? sys.distFingerprint),
  };

  const optional = {
    bunVersion: normalizeString(sys.bunVersion),
    denoVersion: normalizeString(sys.denoVersion),
    turboDisabled: typeof (envStart.turboDisabled ?? sys.turboDisabled) === 'boolean'
      ? (envStart.turboDisabled ?? sys.turboDisabled)
      : null,
    powerSourceAtStart: normalizeString(envStart.powerSourceAtStart ?? cfg.powerSourceAtStart),
    powerSourceStatus: normalizeString(envStart.powerSourceStatus ?? cfg.powerSourceStatus),
    cgroupWeights: normalizeCgroupWeights(cfg.cgroupWeights ?? placement.cgroupWeights),
    hostClass: normalizeString(sys.hostClass ?? cfg.hostClass),
    gitCommit: normalizeString(report.git?.commit ?? sys.gitCommit),
    gitDirty: typeof (report.git?.dirty ?? sys.gitDirty) === 'boolean'
      ? (report.git?.dirty ?? sys.gitDirty)
      : null,
    mode: normalizeString(cfg.mode ?? report.mode),
    experimentHash: normalizeString(cfg.experimentManifest?.experimentHash ?? sys.experimentHash),
    scenarioManifestHash: normalizeString(cfg.scenarioManifest?.manifestHash ?? sys.manifestHash),
    frameworkSet: normalizeStringArray(cfg.frameworks),
    policyVersion: normalizeString(cfg.policyVersion ?? report.policyVersion),
  };

  const missingRequired = REQUIRED_FINGERPRINT_FIELDS.filter((field) => isMissing(required[field]));
  const missingOptional = OPTIONAL_FINGERPRINT_FIELDS.filter((field) => isMissing(optional[field]));
  const canonicalRequired = deepCloneCanonical(required);

  return {
    fingerprintVersion: ENVIRONMENT_FINGERPRINT_VERSION,
    reportSchemaVersion: STORED_REPORT_SCHEMA_V2,
    required: canonicalRequired,
    optional: deepCloneCanonical(optional),
    missingRequired,
    missingOptional,
    staticHash: sha256Hex(canonicalRequired),
  };
}

function stableJson(value) {
  return JSON.stringify(deepCloneCanonical(value));
}

export function diffEnvironmentFingerprints(baselineFp, candidateFp) {
  const baseReq = baselineFp?.required ?? {};
  const candReq = candidateFp?.required ?? {};
  const mismatches = [];

  for (const field of REQUIRED_FINGERPRINT_FIELDS) {
    const a = baseReq[field];
    const b = candReq[field];
    if (isMissing(a) || isMissing(b)) {
      mismatches.push({
        field,
        required: true,
        reason: 'missing_required',
        baseline: isMissing(a) ? 'not recorded' : a,
        latest: isMissing(b) ? 'not recorded' : b,
      });
      continue;
    }
    if (stableJson(a) !== stableJson(b)) {
      mismatches.push({
        field,
        required: true,
        reason: 'value_mismatch',
        baseline: a,
        latest: b,
      });
    }
  }

  const modeA = baselineFp?.optional?.mode ?? null;
  const modeB = candidateFp?.optional?.mode ?? null;
  if (!isMissing(modeA) && !isMissing(modeB) && stableJson(modeA) !== stableJson(modeB)) {
    mismatches.push({
      field: 'mode',
      required: true,
      reason: 'value_mismatch',
      baseline: modeA,
      latest: modeB,
    });
  } else if (
    (modeA === 'controlled' && isMissing(modeB)) ||
    (modeB === 'controlled' && isMissing(modeA))
  ) {
    mismatches.push({
      field: 'mode',
      required: true,
      reason: 'missing_required',
      baseline: isMissing(modeA) ? 'not recorded' : modeA,
      latest: isMissing(modeB) ? 'not recorded' : modeB,
    });
  }

  return mismatches;
}

export function diffOptionalFingerprintCaveats(baselineFp, candidateFp) {
  const baseOpt = baselineFp?.optional ?? {};
  const candOpt = candidateFp?.optional ?? {};
  const caveats = [];
  for (const field of OPTIONAL_FINGERPRINT_FIELDS) {
    const a = baseOpt[field];
    const b = candOpt[field];
    if (isMissing(a) && isMissing(b)) continue;
    if (stableJson(a) !== stableJson(b)) {
      caveats.push(
        `${field} differs: ${isMissing(a) ? 'not recorded' : JSON.stringify(a)} vs ${isMissing(b) ? 'not recorded' : JSON.stringify(b)}`
      );
    }
  }
  return caveats;
}

export function classifyReportSchema(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return 'invalid';
  if (report.schemaVersion === STORED_REPORT_SCHEMA_V2) return 'v2';
  if (report.schemaVersion === LEGACY_REPORT_SCHEMA_V1) return 'v1_legacy';
  if (report.schemaVersion === undefined || report.schemaVersion === null) return 'missing';
  return 'unknown';
}

export function compareSchemaCompatibility(reportA, reportB) {
  const classA = classifyReportSchema(reportA);
  const classB = classifyReportSchema(reportB);

  if (classA === 'v1_legacy' || classB === 'v1_legacy') {
    return {
      compatible: false,
      code: 'E_INCOMPARABLE_SCHEMA_V1',
      reason: `Legacy schema ${LEGACY_REPORT_SCHEMA_V1} lacks canonical environment/attribution/placement evidence and is incomparable with ${STORED_REPORT_SCHEMA_V2}.`,
      schemas: [reportA?.schemaVersion ?? null, reportB?.schemaVersion ?? null],
    };
  }
  if (classA !== 'v2' || classB !== 'v2') {
    return {
      compatible: false,
      code: 'E_INCOMPARABLE_SCHEMA',
      reason: `Unsupported or missing schemaVersion (${JSON.stringify(reportA?.schemaVersion)} vs ${JSON.stringify(reportB?.schemaVersion)}); expected ${STORED_REPORT_SCHEMA_V2}.`,
      schemas: [reportA?.schemaVersion ?? null, reportB?.schemaVersion ?? null],
    };
  }
  return {
    compatible: true,
    code: null,
    reason: null,
    schemas: [STORED_REPORT_SCHEMA_V2, STORED_REPORT_SCHEMA_V2],
  };
}
