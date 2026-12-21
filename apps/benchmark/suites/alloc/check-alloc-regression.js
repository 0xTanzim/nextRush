#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { parseArgsOrExit } from '../../src/core/args.js';
import { UsageError } from '../../src/core/cli-error.js';
import { compareAllocReports, resolveLatestHarnessFile } from '../../src/gates/alloc-regression.js';
import { RESULTS_DIR } from '../../src/core/paths.js';
import { EXIT, allocFingerprint, diffFingerprints, formatMismatches, parseTolerance } from '../../src/gates/regression-gate.js';
import { logError, logHeader, logWarn, log } from '../../src/core/logging.js';

const DEFAULT_ALLOC_TOLERANCE = 0.05;

const args = parseArgsOrExit({
  values: ['harness', 'baseline-file', 'latest-file', 'tolerance', 'results-dir'],
  booleans: ['allow-mismatch'],
});

function usageExit(message) {
  logError(message);
  process.exit(EXIT.USAGE);
}

function loadJson(path) {
  if (!existsSync(path)) usageExit(`Not found: ${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch (err) {
    return usageExit(`Failed to parse ${path}: ${err.message}`);
  }
}

function main() {
  let tolerance;
  try {
    tolerance = parseTolerance(args.tolerance, DEFAULT_ALLOC_TOLERANCE);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    usageExit(error.message);
  }

  const harnessName = args.harness ? String(args.harness) : null;
  if (!harnessName && !(args['baseline-file'] && args['latest-file'])) {
    usageExit('Provide --harness <name>, or both --baseline-file and --latest-file.');
  }

  const resultsDir = args['results-dir'] ? resolve(args['results-dir']) : RESULTS_DIR;
  const baselineFile = args['baseline-file']
    ? String(args['baseline-file'])
    : join(resultsDir, 'baseline', `${harnessName}.json`);

  if (!existsSync(baselineFile)) {
    usageExit(
      `No committed allocation baseline at ${baselineFile}. A pinned baseline is required — re-run the harness ` +
        'and copy its output there.'
    );
  }

  let latestFile;
  try {
    latestFile = args['latest-file'] ? String(args['latest-file']) : resolveLatestHarnessFile(resultsDir, harnessName);
  } catch (error) {
    usageExit(error.message);
  }

  const baseline = loadJson(baselineFile);
  const latest = loadJson(latestFile);

  const mismatches = diffFingerprints(allocFingerprint(baseline), allocFingerprint(latest));
  let mismatchAllowed = false;
  if (mismatches.length > 0) {
    const detail = `baseline and latest were not measured under the same conditions:\n${formatMismatches(mismatches)}`;
    if (args['allow-mismatch'] !== true) {
      logError(`${detail}\nRe-baseline on this runtime, or pass --allow-mismatch for a diagnostic-only comparison.`);
      process.exit(EXIT.ENVIRONMENT_MISMATCH);
    }
    mismatchAllowed = true;
    logWarn(`--allow-mismatch: ${detail}`);
  }

  logHeader(`Allocation Regression Check — ${harnessName ?? baselineFile} (tolerance ${(tolerance * 100).toFixed(0)}%)`);
  log(`baseline: ${baselineFile}`);
  log(`latest:   ${latestFile}`);

  const { regressions, compared } = compareAllocReports(baseline, latest, { tolerance });
  log(`Compared ${compared} metric(s).`);
  if (compared === 0) {
    logError('No metrics in common between baseline and latest. An empty comparison proves nothing.');
    process.exit(EXIT.REGRESSION);
  }

  if (regressions.length === 0) {
    if (mismatchAllowed) {
      logWarn('ADVISORY_ENV_MISMATCH: --allow-mismatch was used; comparison is diagnostic-only and cannot return formal PASS.');
      process.exit(EXIT.ENVIRONMENT_MISMATCH);
    }
    log('✓ No allocation regressions beyond tolerance.');
    process.exit(EXIT.PASS);
  }

  logError(`${regressions.length} allocation regression(s) detected:`);
  for (const r of regressions) log(`  ✗ ${r}`);
  process.exit(EXIT.REGRESSION);
}

main();
