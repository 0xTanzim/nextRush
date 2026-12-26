#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

import { parseArgs } from '../src/core/args.js';
import { UsageError, exitWithError } from '../src/core/cli-error.js';
import { compareRuns } from '../src/gates/compare-runs.js';
import { EXIT } from '../src/core/exit-codes.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { validateStoredReport } from '../src/report/report-validation.js';

const FLAGS = { values: ['a', 'b', 'results-dir'], booleans: ['json', 'fail-on-slower', 'help'] };

const HELP = `Usage: node scripts/compare-runs.js --a <run> --b <run> [--json] [--fail-on-slower] [--results-dir path]

Compares two stored runs cell by cell. Each cell gets the ratio B/A with a 95% bootstrap interval
and a verdict: faster (interval above 1), slower (below 1), tie (includes 1), unresolved (fewer
than two runs in a cell) or invalid. <run> is a run id under the results directory, "latest", or a
directory containing results.json. Nothing is measured.

  --fail-on-slower   exit 1 when any cell is clearly slower in B
  --json             stdout carries exactly one JSON document
`;

function loadRun(ref, resultsRoot) {
  const candidates = [
    isAbsolute(ref) || ref.includes('/') ? resolve(ref) : null,
    join(resultsRoot, ref),
  ].filter(Boolean);
  for (const dir of candidates) {
    const file = join(dir, 'results.json');
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      const problems = validateStoredReport(parsed);
      if (problems.length > 0 && parsed?.schemaVersion !== 'nextrush-benchmark-results/v1') {
        throw new UsageError(
          `invalid results.json for run "${ref}": ${problems.map((p) => `${p.field}: ${p.message}`).join('; ')}`,
          {
            code: 'E_INVALID_REPORT',
            fix: problems[0].fix,
            exitCode: EXIT.ENVIRONMENT,
          }
        );
      }
      return parsed;
    }
  }
  throw new UsageError(`no results.json found for run "${ref}" (looked in ${candidates.join(', ')})`, {
    code: 'E_RUN_NOT_FOUND',
    fix: `Pass a run id from ${resultsRoot}, "latest", or a directory containing results.json.`,
  });
}

function renderHuman(result) {
  const { summary } = result;
  const lines = [
    `Comparing ${result.b.runId} against ${result.a.runId} (${result.direction}).`,
    ...result.caveats.map((c) => `  caveat: ${c}`),
    '',
    '  verdict     ratio   95% CI          framework / scenario @ connections',
  ];
  for (const c of result.cells) {
    const ratio = c.ratio === null ? '—' : c.ratio.toFixed(3);
    const interval = c.lo === null ? 'n/a' : `${c.lo.toFixed(3)}–${c.hi.toFixed(3)}`;
    lines.push(
      `  ${c.verdict.padEnd(10)}  ${ratio.padEnd(6)}  ${interval.padEnd(14)}  ${c.framework} / ${c.scenario} @ ${c.connections}c`
    );
  }
  lines.push(
    '',
    `faster ${summary.faster} · slower ${summary.slower} · tie ${summary.tie} · unresolved ${summary.unresolved} · ` +
      `invalid ${summary.invalid} · only in A ${summary.onlyInA} · only in B ${summary.onlyInB}`
  );
  return `${lines.join('\n')}\n`;
}

const jsonMode = process.argv.includes('--json');
let result;
let args;
try {
  args = parseArgs(process.argv.slice(2), FLAGS);
  if (args.help === true) {
    process.stdout.write(HELP);
    process.exit(EXIT.PASS);
  }
  if (typeof args.a !== 'string' || typeof args.b !== 'string') {
    throw new UsageError('compare needs both --a and --b', {
      code: 'E_COMPARE_ARGS',
      fix: 'Example: node scripts/compare-runs.js --a <baseline-run> --b <candidate-run>',
    });
  }
  const resultsRoot = typeof args['results-dir'] === 'string' ? resolve(args['results-dir']) : RESULTS_DIR;
  result = compareRuns(loadRun(args.a, resultsRoot), loadRun(args.b, resultsRoot));
} catch (error) {
  exitWithError(error, { json: jsonMode });
}

process.stdout.write(jsonMode ? `${JSON.stringify(result)}\n` : renderHuman(result));
if (result.comparisonVerdict === 'INCOMPARABLE') {
  process.exit(EXIT.ENVIRONMENT);
}
const hasBlockingOutcome =
  args['fail-on-slower'] === true &&
  (result.summary.slower > 0 ||
    result.summary.invalid > 0 ||
    result.summary.unresolved > 0 ||
    result.summary.onlyInA > 0 ||
    result.cells.length === 0);
process.exit(hasBlockingOutcome ? EXIT.FAILURE : EXIT.PASS);
