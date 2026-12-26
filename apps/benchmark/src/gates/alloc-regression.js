import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function isMetricLeaf(value) {
  return value !== null && typeof value === 'object' && typeof value.mean === 'number' && Number.isFinite(value.mean);
}

export function compareAllocReports(baseline, latest, { tolerance }) {
  const regressions = [];
  let compared = 0;

  function walk(base, curr, path) {
    if (isMetricLeaf(base) && isMetricLeaf(curr)) {
      compared++;
      if (base.mean === 0 && curr.mean > 0) {
        regressions.push(`${path}: ${base.mean} → ${curr.mean} B/op (increased from zero baseline)`);
        return;
      }
      const increase = base.mean > 0 ? (curr.mean - base.mean) / base.mean : 0;
      if (increase > tolerance) {
        regressions.push(
          `${path}: ${base.mean} → ${curr.mean} B/op (+${(increase * 100).toFixed(1)}%, tolerance ${(tolerance * 100).toFixed(0)}%)`
        );
      }
      return;
    }

    if (typeof base !== 'object' || base === null || typeof curr !== 'object' || curr === null) return;

    for (const key of Object.keys(base)) {
      if (!(key in curr)) continue;
      walk(base[key], curr[key], path ? `${path}.${key}` : key);
    }
  }

  walk(baseline, latest, '');
  return { regressions, compared };
}

export function findAllocRegressions(baseline, latest, options) {
  return compareAllocReports(baseline, latest, options).regressions;
}

export function resolveLatestHarnessFile(resultsDir, harness) {
  const prefix = `${harness}-`;
  const candidates = existsSync(resultsDir)
    ? readdirSync(resultsDir)
        .filter((name) => name.startsWith(prefix) && existsSync(join(resultsDir, name, `${harness}.json`)))
        .sort()
    : [];
  if (candidates.length === 0) {
    throw new Error(
      `no ${harness} results found at ${join(resultsDir, `${prefix}*`, `${harness}.json`)} — run the harness first`
    );
  }
  return join(resultsDir, candidates[candidates.length - 1], `${harness}.json`);
}
