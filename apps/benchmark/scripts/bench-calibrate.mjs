#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseArgsOrExit } from '../src/core/args.js';
import { evaluateObserverCalibration } from '../src/measure/memory-providers.js';

const CALIBRATE_FLAGS = {
  values: ['samples', 'max-overhead-pct'],
  booleans: ['json', 'help'],
};

const args = parseArgsOrExit(CALIBRATE_FLAGS);
const wantJson = args.json === true;
const maxOverheadPct = args['max-overhead-pct'] !== undefined ? Number(args['max-overhead-pct']) : 5;

if (args.help) {
  console.log('Usage: node scripts/bench-calibrate.mjs --samples <file.json> [--max-overhead-pct 5] [--json]');
  console.log('Expected JSON: { "offRps": [..], "onRps": [..] }');
  process.exit(0);
}

if (typeof args.samples !== 'string' || !args.samples) {
  console.error('Error: --samples <file.json> is required (contains { offRps: [], onRps: [] }).');
  process.exit(2);
}

const inputPath = resolve(args.samples);
const payload = JSON.parse(readFileSync(inputPath, 'utf8'));
const offRps = Array.isArray(payload.offRps) ? payload.offRps : [];
const onRps = Array.isArray(payload.onRps) ? payload.onRps : [];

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
