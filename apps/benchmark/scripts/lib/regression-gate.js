import { UsageError } from './args.js';

export const EXIT = Object.freeze({ PASS: 0, REGRESSION: 1, USAGE: 2, ENVIRONMENT_MISMATCH: 3 });

const THROUGHPUT_FIELDS = [
  { field: 'tool', required: true },
  { field: 'platform', required: true },
  { field: 'arch', required: true },
  { field: 'cpuModel', required: true },
  { field: 'cpuCores', required: false },
  { field: 'nodeVersion', required: true },
  { field: 'bunVersion', required: false },
  { field: 'toolVersion', required: true },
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

/** What must be identical for two throughput reports to be comparable. */
export function throughputFingerprint(report) {
  return fingerprint({ ...(report.system ?? {}), tool: report.tool }, THROUGHPUT_FIELDS);
}

/** What must be identical for two allocation reports to be comparable. */
export function allocFingerprint(report) {
  return fingerprint(report, ALLOC_FIELDS);
}

/** Every field that differs between two fingerprints, or is unrecorded where it is required. */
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

/** A fraction in [0, 1]. Anything else throws, because NaN would make every `drop > tolerance` comparison false. */
export function parseTolerance(raw, fallback) {
  if (raw === undefined) return fallback;
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new UsageError(`invalid --tolerance "${raw}" (expected a fraction between 0 and 1, e.g. 0.1 for 10%)`);
  }
  return value;
}
