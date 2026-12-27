#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { computeStats } from '../../src/core/stats.js';
import { RESULTS_DIR } from '../../src/core/paths.js';
import { logError, logHeader, logResult, logStep, logWarn } from '../../src/core/logging.js';
import { parseArgs } from '../../src/core/args.js';
import { ensureDir, saveResults } from '../../src/core/fsx.js';
import { timestamp } from '../../src/core/time.js';

const ALLOC_FLAGS = {
  values: ['runs', 'n', 'semi'],
  booleans: ['trace-gc', 'help'],
};

const args = parseArgs(process.argv.slice(2), ALLOC_FLAGS);
const runs = args.runs ? Number.parseInt(String(args.runs), 10) : 5;
const N = args.n ? Number.parseInt(String(args.n), 10) : 50_000;
const SEMI = args.semi ? Number.parseInt(String(args.semi), 10) : 256;
const TRACE_GC = Boolean(args['trace-gc']);
const MAX_RETRIES = 3;

const CHILD_SCRIPT = join(import.meta.dirname, 'native-hello-alloc-child.js');

const VARIANTS = [{ id: 'native-hello', label: 'native hello-world (no express-bridge import)' }];

function nodeArgs() {
  const flags = ['--expose-gc', `--max-semi-space-size=${SEMI}`];
  if (TRACE_GC) flags.push('--trace-gc');
  return flags;
}

function parseChildResult(stdout) {
  const lines = String(stdout).trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('{') && line.includes('"bytesPerOp"')) {
      return JSON.parse(line);
    }
  }
  throw new Error(`no result JSON in child stdout:\n${stdout}`);
}

function countGcBetweenMarkers(stderr) {
  const lines = String(stderr).split('\n');
  let inWindow = false;
  let count = 0;
  for (const line of lines) {
    if (line.includes('MEASURE_START')) inWindow = true;
    else if (line.includes('MEASURE_END')) inWindow = false;
    else if (inWindow && /\b(Scavenge|Mark-Compact|Mark-sweep)\b/.test(line)) count++;
  }
  return count;
}

function runOnce(variantId) {
  const result = spawnSync(
    process.execPath,
    [...nodeArgs(), CHILD_SCRIPT, variantId, String(N)],
    { encoding: 'utf-8', env: { ...process.env, NODE_ENV: 'production' } }
  );
  if (result.status !== 0) {
    throw new Error(`native-hello-alloc-child.js failed for ${variantId}: ${result.stderr || result.stdout}`);
  }
  const parsed = parseChildResult(result.stdout);
  const gcInWindow = TRACE_GC ? countGcBetweenMarkers(result.stdout) : null;
  return { bytesPerOp: parsed.bytesPerOp, gcCount: parsed.gcCount, gcInWindow };
}

function measureVariant(variantId) {
  const samples = [];
  let rejected = 0;
  while (samples.length < runs) {
    let sample;
    let attempts = 0;
    do {
      sample = runOnce(variantId);
      const dirty = sample.gcCount > 0 || (sample.gcInWindow ?? 0) > 0;
      if (!dirty) break;
      rejected++;
      attempts++;
    } while (attempts < MAX_RETRIES);

    if (sample.gcCount > 0 || (sample.gcInWindow ?? 0) > 0) {
      throw new Error(
        `${variantId}: GC fired during the measured window after ${MAX_RETRIES} retries ` +
          `(gcCount=${sample.gcCount}, gcInWindow=${sample.gcInWindow}). ` +
          `Raise --semi (currently ${SEMI}MB) or lower --n (currently ${N}).`
      );
    }
    samples.push(sample.bytesPerOp);
  }
  return { stats: computeStats(samples), rejected };
}

function main() {
  logHeader('GROSS Allocation Micro-Bench — native hello-world (RFC-035 unused-path hard gate)');
  logResult('Runs per variant', runs);
  logResult('Requests per run (N)', N.toLocaleString());
  logResult('Young gen (--max-semi-space-size)', `${SEMI} MB`);
  if (TRACE_GC) logWarn('--trace-gc calibration mode: bracketing GC trace between window markers.');

  const report = {
    timestamp: new Date().toISOString(),
    method: 'gross-allocation (no mid-loop GC; heapUsed delta / N)',
    node: process.version,
    runs,
    requestsPerRun: N,
    maxSemiSpaceSizeMB: SEMI,
    variants: {},
  };

  for (const v of VARIANTS) {
    logStep(`Measuring ${v.label}...`);
    const measured = measureVariant(v.id);
    report.variants[v.id] = { label: v.label, ...measured.stats, rejectedRuns: measured.rejected };
    logResult(v.label, `${measured.stats.mean.toFixed(1)} B/req +/- ${measured.stats.stddev.toFixed(1)} (cv ${measured.stats.cv}%)`);
  }

  const resultsDir = join(RESULTS_DIR, `native-hello-alloc-${timestamp()}`);
  ensureDir(resultsDir);
  saveResults(resultsDir, 'native-hello-alloc.json', report);
  logResult('Saved to', resultsDir);
}

try {
  main();
} catch (err) {
  logError(String(err?.stack ?? err));
  process.exit(1);
}
