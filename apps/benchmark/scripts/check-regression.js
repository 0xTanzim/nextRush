#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { REGRESSION_TOLERANCE } from '../catalog/constants.js';
import { UsageError, parseArgsOrExit } from '../src/core/args.js';
import { withRecomputedPublishable } from '../src/gates/publishable.js';
import { EXIT, diffFingerprints, formatMismatches, parseTolerance, throughputFingerprint } from '../src/gates/regression-gate.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { log, logError, logHeader, logWarn } from '../src/core/logging.js';

const args = parseArgsOrExit({
  values: ['baseline', 'latest', 'tolerance'],
  booleans: ['allow-mismatch'],
});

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
    return withRecomputedPublishable(JSON.parse(readFileSync(file, 'utf-8')));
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

  const baseline = loadReport(baselineDir);
  const latest = loadReport(latestDir);
  if (!baseline || !latest) process.exit(EXIT.USAGE);

  if (!baseline.publishable || !latest.publishable) {
    logWarn('Baseline or latest was produced by a non-publishable run — comparison is advisory only.');
  }

  const mismatches = diffFingerprints(throughputFingerprint(baseline), throughputFingerprint(latest));
  if (mismatches.length > 0) {
    const detail = `baseline and latest were not measured in the same environment:\n${formatMismatches(mismatches)}`;
    if (args['allow-mismatch'] !== true) {
      logError(`${detail}\nA throughput comparison across environments is meaningless. Re-measure the baseline here, or pass --allow-mismatch for a diagnostic-only comparison.`);
      process.exit(EXIT.ENVIRONMENT_MISMATCH);
    }
    logWarn(`--allow-mismatch: ${detail}`);
  }

  logHeader(`Regression Check (tolerance ${(tolerance * 100).toFixed(0)}%)`);

  const regressions = [];
  let compared = 0;

  for (const fwId of Object.keys(latest.results || {})) {
    const fwLatest = latest.results[fwId];
    if (fwLatest.error) continue;
    for (const scenarioId of Object.keys(fwLatest.scenarios || {})) {
      const conns = Object.keys(fwLatest.scenarios[scenarioId].concurrencyResults || {});
      for (const conn of conns) {
        const now = meanRps(latest, fwId, scenarioId, conn);
        const base = meanRps(baseline, fwId, scenarioId, conn);
        if (typeof now !== 'number' || typeof base !== 'number' || base <= 0) continue;
        compared++;
        const drop = 1 - now / base;
        if (drop > tolerance) {
          regressions.push(
            `${fwId} · ${scenarioId} @${conn}c: ${Math.round(base).toLocaleString()} → ${Math.round(now).toLocaleString()} RPS (−${(drop * 100).toFixed(1)}%)`
          );
        }
      }
    }
  }

  log(`Compared ${compared} data point(s).`);
  if (compared === 0) {
    logError(
      'No data points in common between baseline and latest (no shared framework · scenario · connection cell). ' +
        'An empty comparison proves nothing — run the same scenarios and connection levels as the baseline.'
    );
    process.exit(EXIT.REGRESSION);
  }

  if (regressions.length === 0) {
    log('✓ No regressions beyond tolerance.');
    process.exit(EXIT.PASS);
  }

  logError(`${regressions.length} regression(s) detected:`);
  for (const r of regressions) log(`  ✗ ${r}`);
  process.exit(EXIT.REGRESSION);
}

main();
