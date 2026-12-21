#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { evaluateObserverCalibration } from '../src/measure/memory-providers.js';

const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const samplesIdx = args.indexOf('--samples');
const maxIdx = args.indexOf('--max-overhead-pct');
const maxOverheadPct = maxIdx >= 0 ? Number(args[maxIdx + 1]) : 5;

if (args.includes('--help')) {
  console.log('Usage: node scripts/bench-calibrate.mjs --samples <file.json> [--max-overhead-pct 5] [--json]');
  console.log('Expected JSON: { "offRps": [..], "onRps": [..] }');
  process.exit(0);
}

if (samplesIdx < 0 || !args[samplesIdx + 1]) {
  console.error('Error: --samples <file.json> is required (contains { offRps: [], onRps: [] }).');
  process.exit(2);
}

const inputPath = resolve(args[samplesIdx + 1]);
const payload = JSON.parse(readFileSync(inputPath, 'utf8'));
const offRps = Array.isArray(payload.offRps)
  ? payload.offRps
  : Array.isArray(payload.baselineRps)
    ? payload.baselineRps
    : [];
const onRps = Array.isArray(payload.onRps)
  ? payload.onRps
  : Array.isArray(payload.observedRps)
    ? payload.observedRps
    : [];

const result = evaluateObserverCalibration({ offRps, onRps, maxOverheadPct });
const report = {
  schema: 'nextrush-calibrate/v1',
  timestamp: new Date().toISOString(),
  inputPath,
  maxOverheadPct,
  result,
};

if (wantJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Calibration: ${result.status ?? 'unknown'} (overhead=${result.overheadPct ?? 'n/a'}%, max=${maxOverheadPct}%, withinBudget=${result.withinBudget})`);
}

process.exitCode = result.status === 'measured' && result.withinBudget === true ? 0 : 1;
