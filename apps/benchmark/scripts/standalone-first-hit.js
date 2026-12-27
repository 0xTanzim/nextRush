#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { computeStats } from '../src/core/stats.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { logHeader, logResult, logStep } from '../src/core/logging.js';
import { parseArgs } from '../src/core/args.js';
import { ensureDir, saveResults } from '../src/core/fsx.js';
import { timestamp } from '../src/core/time.js';

const FIRST_HIT_FLAGS = {
  values: ['scales', 'runs'],
  booleans: ['help'],
};

const args = parseArgs(process.argv.slice(2), FIRST_HIT_FLAGS);
const scales = (args.scales ? String(args.scales).split(',') : ['100', '1000']).map((s) =>
  parseInt(s, 10)
);
const runs = args.runs ? parseInt(args.runs, 10) : 5;

const CHILD_SCRIPT = join(import.meta.dirname, 'standalone-first-hit-child.mjs');

function runOnce(n) {
  const result = spawnSync(process.execPath, [CHILD_SCRIPT, String(n)], {
    encoding: 'utf-8',
    env: { ...process.env, NODE_ENV: 'production' },
  });
  if (result.status !== 0) {
    throw new Error(
      `standalone-first-hit-child.mjs failed for n=${n}: ${result.stderr || result.stdout}`
    );
  }
  const line = result.stdout.trim().split('\n').pop();
  return JSON.parse(line);
}

function main() {
  logHeader('Standalone Router First-Hit Cost');
  logResult('Scales', scales.join(', '));
  logResult('Runs per scale', runs);

  const byScale = {};
  for (const n of scales) {
    logStep(`Measuring standalone routes() at N=${n} routes (${runs} cold processes)...`);
    const firstHits = [];
    const steadyStates = [];
    for (let i = 0; i < runs; i++) {
      const parsed = runOnce(n);
      firstHits.push(parsed.firstHitMs);
      steadyStates.push(parsed.steadyStateUs);
    }
    const firstHit = computeStats(firstHits);
    const steadyState = computeStats(steadyStates);
    byScale[n] = { firstHit, steadyState };
    logResult(
      `N=${n}`,
      `first hit ${firstHit.mean}ms ± ${firstHit.stddev}ms`,
      `steady ${steadyState.mean}µs/req`
    );
  }

  const report = {
    timestamp: new Date().toISOString(),
    runs,
    scales: [...scales].sort((a, b) => a - b),
    results: byScale,
  };

  const resultsDir = join(RESULTS_DIR, `standalone-first-hit-${timestamp()}`);
  ensureDir(resultsDir);
  saveResults(resultsDir, 'standalone-first-hit.json', report);
  logResult('Saved to', resultsDir);
}

main();
