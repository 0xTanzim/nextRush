import { UsageError } from '../core/cli-error.js';
import {
  buildEnvironmentFingerprint,
  diffEnvironmentFingerprints,
} from '../core/environment-fingerprint.js';
import { EXIT as SHARED_EXIT } from '../core/exit-codes.js';

export const EXIT = Object.freeze({
  PASS: SHARED_EXIT.PASS,
  REGRESSION: SHARED_EXIT.FAILURE,
  USAGE: SHARED_EXIT.USAGE,
  ENVIRONMENT_MISMATCH: SHARED_EXIT.ENVIRONMENT,
});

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
  return buildEnvironmentFingerprint(report);
}

export function allocFingerprint(report) {
  return fingerprint(report, ALLOC_FIELDS);
}

export function diffFingerprints(baseline, latest) {
  if (baseline?.fingerprintVersion !== undefined || latest?.fingerprintVersion !== undefined) {
    return diffEnvironmentFingerprints(baseline, latest);
  }
  const specs = FIELD_SPECS.get(baseline) ?? FIELD_SPECS.get(latest) ?? [];
  const mismatches = [];
  for (const { field, required } of specs) {
    const a = baseline[field];
    const b = latest[field];
    const missing = a === undefined || b === undefined;
    if (missing && !required && a === b) continue;
    if (missing || JSON.stringify(a) !== JSON.stringify(b)) {
      mismatches.push({ field, baseline: a ?? 'not recorded', latest: b ?? 'not recorded' });
    }
  }
  return mismatches;
}

export function formatMismatches(mismatches) {
  return mismatches
    .map(
      (m) =>
        `  ${m.field}${m.reason ? ` (${m.reason})` : ''}: baseline ${JSON.stringify(m.baseline)}, latest ${JSON.stringify(m.latest)}`
    )
    .join('\n');
}

export function parseTolerance(raw, fallback) {
  if (raw === undefined) return fallback;
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new UsageError(`invalid --tolerance "${raw}" (expected a fraction between 0 and 1, e.g. 0.1 for 10%)`);
  }
  return value;
}
