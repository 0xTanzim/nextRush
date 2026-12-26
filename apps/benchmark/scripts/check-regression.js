#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { REGRESSION_TOLERANCE } from '../catalog/constants.js';
import { compareSchemaCompatibility } from '../src/core/environment-fingerprint.js';
import { parseArgsOrExit } from '../src/core/args.js';
import { UsageError } from '../src/core/cli-error.js';
import { parseLatencyToMs } from '../src/core/stats.js';
import { withRecomputedPublishable } from '../src/gates/publishable.js';
import { EXIT, diffFingerprints, formatMismatches, parseTolerance, throughputFingerprint } from '../src/gates/regression-gate.js';
import { evaluateMandatoryCellCoverage, evaluateWorkloadBudget } from '../src/gates/workload-budgets.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { log, logError, logHeader, logWarn } from '../src/core/logging.js';
import { validateStoredReport } from '../src/report/report-validation.js';

const HELP = `Usage: node scripts/check-regression.js [options]

Checks a candidate benchmark run against a stored baseline across throughput and workload guardrails.
Unpaired batch comparisons are advisory only; missing mandatory cells yield INCONCLUSIVE (exit 1).

  --baseline <dir>          Baseline results directory (default: results/baseline)
  --latest <dir>            Latest results directory (default: results/latest)
  --tolerance <fraction>    Allowed RPS drop fraction 0..1 (default: ${REGRESSION_TOLERANCE})
  --mandatory-cells <csv>   Comma-separated fw|scenario|conn cells required for a complete verdict
  --allow-mismatch          Warn instead of exiting on environment fingerprint mismatches
  --help                    Print this help
`;

const args = parseArgsOrExit({
  values: ['baseline', 'latest', 'tolerance', 'mandatory-cells'],
  booleans: ['allow-mismatch', 'help'],
});

if (args.help === true) {
  process.stdout.write(HELP);
  process.exit(EXIT.PASS);
}

let tolerance;
try {
  tolerance = parseTolerance(args.tolerance, REGRESSION_TOLERANCE);
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  logError(error.message);
  process.exit(EXIT.USAGE);
}

const baselineDir = args.baseline || join(RESULTS_DIR, 'baseline');
const latestDir = args.latest || join(RESULTS_DIR, 'latest');

function loadReport(dir) {
  const file = join(dir, 'results.json');
  if (!existsSync(file)) {
    logError(`No results.json in ${dir}`);
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8'));
    return parsed;
  } catch (err) {
    logError(`Failed to parse ${file}: ${err.message}`);
    return null;
  }
}

function meanRps(report, fwId, scenarioId, conn) {
  return report.results?.[fwId]?.scenarios?.[scenarioId]?.concurrencyResults?.[conn]?.stats?.mean;
}

function main() {
  if (!existsSync(baselineDir)) {
    logError(`No baseline at ${baselineDir}.`);
    logWarn(
      'Create one from a publishable run: `pnpm bench:compare --profile full`, then ' +
        '`cp -r results/latest results/baseline`.'
    );
    process.exit(EXIT.USAGE);
  }

  const rawBaseline = loadReport(baselineDir);
  const rawLatest = loadReport(latestDir);
  if (!rawBaseline || !rawLatest) process.exit(EXIT.USAGE);

  const schemaCompat = compareSchemaCompatibility(rawBaseline, rawLatest);
  if (!schemaCompat.compatible) {
    logError(`${schemaCompat.code}: ${schemaCompat.reason} (--allow-mismatch cannot bypass schema incompatibility).`);
    process.exit(EXIT.ENVIRONMENT_MISMATCH);
  }
  for (const [label, rep] of [['baseline', rawBaseline], ['latest', rawLatest]]) {
    const problems = validateStoredReport(rep);
    if (problems.length > 0) {
      logError(`Invalid ${label} report: ${problems.map((p) => `${p.field}: ${p.message}`).join('; ')}`);
      process.exit(EXIT.ENVIRONMENT_MISMATCH);
    }
  }

  const baseline = withRecomputedPublishable(rawBaseline);
  const latest = withRecomputedPublishable(rawLatest);

  const advisoryNonPublishable = !baseline.publishable || !latest.publishable;
  if (advisoryNonPublishable) {
    logWarn('Baseline or latest was produced by a non-publishable run — outcome is ADVISORY_NON_PUBLISHABLE (not a formal regression gate).');
  }

  const mismatches = diffFingerprints(throughputFingerprint(baseline), throughputFingerprint(latest));
  let mismatchAllowed = false;
  if (mismatches.length > 0) {
    const hasMissingRequired = mismatches.some((m) => m.reason === 'missing_required');
    const detail = `baseline and latest were not measured in the same environment:\n${formatMismatches(mismatches)}`;
    if (hasMissingRequired || args['allow-mismatch'] !== true) {
      logError(`${detail}\nA throughput comparison across environments is meaningless. Re-measure the baseline here${hasMissingRequired ? '' : ', or pass --allow-mismatch for a diagnostic-only comparison'}.`);
      process.exit(EXIT.ENVIRONMENT_MISMATCH);
    }
    mismatchAllowed = true;
    logWarn(`--allow-mismatch: ${detail}`);
  }

  logHeader(`Regression Check (tolerance ${(tolerance * 100).toFixed(0)}%)`);

  const regressions = [];
  const inconclusive = [];
  const comparedKeys = [];
  let compared = 0;

  const allFwIds = new Set([...Object.keys(baseline.results || {}), ...Object.keys(latest.results || {})]);
  for (const fwId of allFwIds) {
    const fwLatest = latest.results?.[fwId];
    const fwBase = baseline.results?.[fwId];
    if (fwLatest?.error) {
      regressions.push(`${fwId}: candidate framework errored (${fwLatest.error})`);
      continue;
    }
    const allScenarios = new Set([
      ...Object.keys(fwBase?.scenarios || {}),
      ...Object.keys(fwLatest?.scenarios || {}),
    ]);
    for (const scenarioId of allScenarios) {
      const conns = new Set([
        ...Object.keys(fwBase?.scenarios?.[scenarioId]?.concurrencyResults || {}),
        ...Object.keys(fwLatest?.scenarios?.[scenarioId]?.concurrencyResults || {}),
      ]);
      for (const conn of conns) {
        const now = meanRps(latest, fwId, scenarioId, conn);
        const base = meanRps(baseline, fwId, scenarioId, conn);
        const cellKey = `${fwId}|${scenarioId}|${conn}`;
        if (typeof base === 'number' && base > 0 && typeof now !== 'number') {
          inconclusive.push(`${cellKey} (missing in candidate)`);
          continue;
        }
        if (typeof now !== 'number' || typeof base !== 'number' || base <= 0) continue;
        const nowCell = fwLatest.scenarios[scenarioId].concurrencyResults[conn];
        const baseCell = baseline.results?.[fwId]?.scenarios?.[scenarioId]?.concurrencyResults?.[conn];
        if (
          nowCell?.invalid === true ||
          baseCell?.invalid === true ||
          nowCell?.evidence?.validity?.status === 'INVALID_CONTAMINATED' ||
          baseCell?.evidence?.validity?.status === 'INVALID_CONTAMINATED'
        ) {
          inconclusive.push(`${cellKey} (invalid cell)`);
          continue;
        }
        compared++;
        const drop = 1 - now / base;
        if (drop > tolerance) {
          regressions.push(
            `${fwId} · ${scenarioId} @${conn}c: ${Math.round(base).toLocaleString()} → ${Math.round(now).toLocaleString()} RPS (−${(drop * 100).toFixed(1)}%)`
          );
        }
        const nowP99 = parseLatencyToMs(nowCell?.latency?.p99);
        const baseP99 = parseLatencyToMs(baseCell?.latency?.p99);
        const extractRssKb = (cell) => {
          if (typeof cell?.rssKb === 'number' && Number.isFinite(cell.rssKb)) return cell.rssKb;
          if (typeof cell?.resources?.rssPeakBytes === 'number' && Number.isFinite(cell.resources.rssPeakBytes)) {
            return Math.round(cell.resources.rssPeakBytes / 1024);
          }
          return null;
        };
        const extractErrPct = (cell) => {
          if (typeof cell?.errorRatePct === 'number' && Number.isFinite(cell.errorRatePct)) return cell.errorRatePct;
          const runs = Array.isArray(cell?.runs) ? cell.runs : [];
          if (runs.length === 0) return null;
          let errs = 0;
          let reqs = 0;
          for (const r of runs) {
            const e = r?.errors;
            if (!e || typeof e !== 'object') return null;
            const errCount = typeof e.total === 'number' && Number.isFinite(e.total) ? e.total : null;
            if (errCount === null) {
              const keys = ['connect', 'read', 'write', 'timeout'];
              if (keys.some((k) => typeof e[k] !== 'number' || !Number.isFinite(e[k]))) return null;
              errs += e.connect + e.read + e.write + e.timeout;
            } else {
              errs += errCount;
            }
            if (typeof e.nonOk !== 'number' || !Number.isFinite(e.nonOk)) return null;
            errs += e.nonOk;
            if (typeof r?.requests !== 'number' || !Number.isFinite(r.requests) || r.requests <= 0) return null;
            reqs += r.requests;
          }
          return reqs > 0 ? Math.round((errs / reqs) * 10000) / 100 : null;
        };
        const budgetEval = evaluateWorkloadBudget(scenarioId, {
          baseline: {
            rps: base,
            p99Ms: baseP99,
            rssKb: extractRssKb(baseCell),
            errorRatePct: extractErrPct(baseCell),
          },
          candidate: {
            rps: now,
            p99Ms: nowP99,
            rssKb: extractRssKb(nowCell),
            errorRatePct: extractErrPct(nowCell),
          },
        });
        if (budgetEval.verdict === 'REJECT_REGRESSION') {
          for (const v of budgetEval.guardrailViolations) {
            regressions.push(
              `${fwId} · ${scenarioId} @${conn}c [budget:${v.metric}]: ${v.baseline} → ${v.candidate} (+${v.regressionPct}% > max ${v.maxAllowedPct}%)`
            );
          }
          if (budgetEval.guardrailViolations.length === 0) {
            regressions.push(
              `${fwId} · ${scenarioId} @${conn}c [budget:${budgetEval.primaryMetric}]: regression ${budgetEval.primaryRegressionPct}%`
            );
          }
        } else if (budgetEval.verdict === 'INCONCLUSIVE') {
          inconclusive.push(`${cellKey} (${budgetEval.reason ?? `missing: ${budgetEval.missingMetrics.join(',')}`})`);
        } else {
          comparedKeys.push(cellKey);
        }
      }
    }
  }

  if (typeof args['mandatory-cells'] === 'string' && args['mandatory-cells'].trim()) {
    const required = args['mandatory-cells'].split(',').map((s) => s.trim()).filter(Boolean);
    const cov = evaluateMandatoryCellCoverage(comparedKeys, required);
    if (cov.verdict === 'INCONCLUSIVE') {
      logError(`INCONCLUSIVE: missing or invalid mandatory cell(s): ${cov.missingCells.join(', ')}`);
      process.exit(EXIT.REGRESSION);
    }
  }

  log(`Compared ${compared} data point(s).`);
  if (regressions.length > 0) {
    logError(`${regressions.length} regression(s) detected:`);
    for (const r of regressions) log(`  ✗ ${r}`);
    process.exit(EXIT.REGRESSION);
  }

  if (compared === 0) {
    if (inconclusive.length > 0) {
      logWarn(`INCONCLUSIVE: ${inconclusive.length} cell(s) lacked valid policy/metrics: ${inconclusive.join('; ')}`);
    }
    logError(
      'No data points in common between baseline and latest (no shared framework · scenario · connection cell). ' +
        'An empty comparison proves nothing — run the same scenarios and connection levels as the baseline.'
    );
    process.exit(EXIT.REGRESSION);
  }

  if (inconclusive.length > 0) {
    logWarn(`INCONCLUSIVE: ${inconclusive.length} cell(s) lacked valid policy/metrics: ${inconclusive.join('; ')}`);
    process.exit(EXIT.REGRESSION);
  }

  if (mismatchAllowed) {
    logWarn('ADVISORY_ENV_MISMATCH: --allow-mismatch was used; comparison is diagnostic-only and cannot return formal PASS.');
    process.exit(EXIT.ENVIRONMENT_MISMATCH);
  }

  if (advisoryNonPublishable) {
    logWarn('ADVISORY_NON_PUBLISHABLE: no regressions in advisory data, but run is not eligible as a formal gate.');
    process.exit(EXIT.ENVIRONMENT_MISMATCH);
  }

  log('✓ No regressions beyond tolerance.');
  process.exit(EXIT.PASS);
}

main();
