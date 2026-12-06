#!/usr/bin/env node

import { parseArgs } from '../src/core/args.js';
import { exitWithError } from '../src/core/cli-error.js';
import { diagnose } from '../src/doctor/doctor.js';
import { readLiveProbes } from '../src/doctor/doctor-probes.js';
import { EXIT } from '../src/core/exit-codes.js';

const FLAGS = { values: [], booleans: ['json', 'publish', 'help'] };

const HELP = `Usage: node scripts/doctor.js [--json] [--publish]

Read-only check of this host and the harness setup. It changes nothing and never runs sudo;
where a setting needs changing it prints the command for you to run.

  --json      stdout carries exactly one JSON document (schema nextrush-benchmark-doctor/v1)
  --publish   exit non-zero unless the host could back a publishable run (3 environment, 4 missing tool)
  --help      print this help

Exit codes: 0 pass, 2 usage, 3 environment, 4 missing tool.
`;

const MARK = { pass: 'ok  ', warn: 'warn', fail: 'FAIL', skip: 'skip' };

function renderHuman(report) {
  const lines = report.checks.map((c) => {
    const fix = c.fix && c.status !== 'pass' ? `\n         fix: ${c.fix}` : '';
    return `  ${MARK[c.status]}  ${c.id.padEnd(17)} ${c.message}${fix}`;
  });
  const verdict = report.publishReady
    ? 'Ready for a publishable run.'
    : `Not ready to publish: ${report.blockers.map((b) => b.id).join(', ') || 'see failures above'}.`;
  return `${lines.join('\n')}\n\n${verdict}\n`;
}

let args;
try {
  args = parseArgs(process.argv.slice(2), FLAGS);
} catch (error) {
  exitWithError(error, { json: process.argv.includes('--json') });
}

if (args.help === true) {
  process.stdout.write(HELP);
  process.exit(EXIT.PASS);
}

const report = diagnose(readLiveProbes(), { publish: args.publish === true });
process.stdout.write(args.json === true ? `${JSON.stringify(report)}\n` : renderHuman(report));
process.exit(report.exitCode);
