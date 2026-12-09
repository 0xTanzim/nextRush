#!/usr/bin/env node
import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

import { parseArgs } from '../src/core/args.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { timestamp } from '../src/core/time.js';
import { runXray } from './xray.mjs';

const args = parseArgs();
if (args.help) {
  console.log(`Usage: node scripts/gc-profile.mjs [--rt node|bun] [--scenario hello-world] [--connections 512] [--warmup 15s] [--duration 60s] [--out dir]`);
  process.exit(0);
}

const outDir = typeof args.out === 'string' ? resolve(args.out) : join(RESULTS_DIR, `gc-${timestamp()}`);
mkdirSync(outDir, { recursive: true });

const res = await runXray({
  rt: typeof args.rt === 'string' ? args.rt : 'node',
  scenario: typeof args.scenario === 'string' ? args.scenario : 'hello-world',
  passes: '4',
  warmup: typeof args.warmup === 'string' ? args.warmup : '15s',
  duration: typeof args.duration === 'string' ? args.duration : '60s',
  'diag-duration': typeof args.duration === 'string' ? args.duration : '60s',
  connections: Number(args.connections ?? 512),
  out: outDir,
});

const mem = res.data.passes.mem || {};
const report = {
  schema: 'nextrush-gc-profile/v1',
  timestamp: res.data.timestamp,
  runtime: res.data.runtime,
  runtimeVersion: res.data.runtimeVersion,
  scenario: res.data.scenario,
  connections: res.data.connections,
  duration: res.data.duration,
  gc: mem.gc,
  eventLoop: mem.eventLoop,
  smapsBefore: mem.smapsBefore,
  smapsAfter: mem.smapsAfter,
  heapFiles: mem.heapFiles,
};
writeFileSync(join(outDir, 'gc-profile.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report, null, 2));
