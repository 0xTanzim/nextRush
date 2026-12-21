import { UsageError } from '../core/cli-error.js';
import { EXIT as SHARED_EXIT } from '../core/exit-codes.js';

export const EXIT = Object.freeze({
  PASS: SHARED_EXIT.PASS,
  REGRESSION: SHARED_EXIT.FAILURE,
  USAGE: SHARED_EXIT.USAGE,
  ENVIRONMENT_MISMATCH: SHARED_EXIT.ENVIRONMENT,
});

const THROUGHPUT_FIELDS = [
  { field: 'tool', required: true },
  { field: 'platform', required: true },
  { field: 'arch', required: true },
  { field: 'cpuModel', required: true },
  { field: 'cpuCores', required: false },
  { field: 'nodeVersion', required: true },
  { field: 'bunVersion', required: false },
  { field: 'toolVersion', required: true },
  { field: 'kernelVersion', required: false },
  { field: 'turboDisabled', required: false },
  { field: 'gitDirty', required: false },
  { field: 'distFingerprint', required: false },
  { field: 'manifestHash', required: false },
  { field: 'experimentHash', required: false },
  { field: 'governor', required: false },
];

const ALLOC_FIELDS = [
  { field: 'node', required: true },
  { field: 'method', required: true },
  { field: 'requestsPerRun', required: true },
  { field: 'maxSemiSpaceSizeMB', required: true },
];

const FIELD_SPECS = new WeakMap();

function fingerprint(source, specs) {
  const result = Object.fromEntries(specs.map(({ field }) => [field, source[field]]));
  FIELD_SPECS.set(result, specs);
  return result;
}

export function throughputFingerprint(report) {
  const sys = report?.system ?? {};
  const cfg = report?.configuration ?? {};
  const envStart = cfg.environmentStart ?? {};
  return fingerprint(
    {
      ...sys,
      tool: report?.tool,
      governor: sys.governor ?? envStart.governor,
      turboDisabled: sys.turboDisabled ?? envStart.turboDisabled,
      gitDirty: sys.gitDirty ?? report?.git?.dirty,
      distFingerprint: sys.distFingerprint ?? cfg.buildFreshness?.fingerprint,
      manifestHash: sys.manifestHash ?? cfg.scenarioManifest?.manifestHash,
      experimentHash: sys.experimentHash ?? cfg.experimentManifest?.experimentHash,
    },
    THROUGHPUT_FIELDS
  );
}

export function allocFingerprint(report) {
  return fingerprint(report, ALLOC_FIELDS);
}

export function diffFingerprints(baseline, latest) {
  const specs = FIELD_SPECS.get(baseline) ?? FIELD_SPECS.get(latest) ?? [];
  const mismatches = [];
  for (const { field, required } of specs) {
    const a = baseline[field];
    const b = latest[field];
    const missing = a === undefined || b === undefined;
    if (missing && !required && a === b) continue;
    if (missing || String(a) !== String(b)) {
      mismatches.push({ field, baseline: a ?? 'not recorded', latest: b ?? 'not recorded' });
    }
  }
  return mismatches;
}

export function formatMismatches(mismatches) {
  return mismatches.map((m) => `  ${m.field}: baseline ${m.baseline}, latest ${m.latest}`).join('\n');
}

export function parseTolerance(raw, fallback) {
  if (raw === undefined) return fallback;
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new UsageError(`invalid --tolerance "${raw}" (expected a fraction between 0 and 1, e.g. 0.1 for 10%)`);
  }
  return value;
}
