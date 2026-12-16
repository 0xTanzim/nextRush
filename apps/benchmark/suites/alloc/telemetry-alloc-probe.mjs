#!/usr/bin/env node
/**
 * Parameterized telemetry allocation & overhead probe (Phase 2).
 *
 * Measures steady-state heap bytes/op for `app.fetch` hello-world under:
 *   - off          (no createTelemetry)
 *   - ratio: 0.01  (createTelemetry sampling)
 *   - ratio: 1.0   (createTelemetry sampling)
 *
 * Node:  node --expose-gc suites/alloc/telemetry-alloc-probe.mjs
 * Bun:   bun suites/alloc/telemetry-alloc-probe.mjs
 *
 * Prints one JSON document to stdout (schema nextrush-telemetry-alloc-probe/v1).
 */

import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createTelemetry } from '@nextrush/telemetry';

const MODES = [
  { id: 'off', ratio: null },
  { id: 'ratio-0.01', ratio: 0.01 },
  { id: 'ratio-1.0', ratio: 1.0 },
];

const N = Number.parseInt(process.env.NEXTRUSH_TEL_ALLOC_N ?? '20000', 10);
const WARMUP = Number.parseInt(process.env.NEXTRUSH_TEL_ALLOC_WARMUP ?? '5000', 10);
const RUNS = Number.parseInt(process.env.NEXTRUSH_TEL_ALLOC_RUNS ?? '3', 10);

function runtimeLabel() {
  if (typeof globalThis.Bun !== 'undefined') return `bun ${Bun.version}`;
  return `node ${process.version}`;
}

function forceGc() {
  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
    globalThis.gc();
    return 'node-expose-gc';
  }
  if (typeof globalThis.Bun !== 'undefined' && typeof Bun.gc === 'function') {
    Bun.gc(true);
    Bun.gc(true);
    return 'bun-gc';
  }
  return null;
}

function heapUsed() {
  if (typeof process.memoryUsage === 'function') {
    return process.memoryUsage().heapUsed;
  }
  return 0;
}

async function buildApp(ratio) {
  const router = createRouter();
  const options =
    ratio === null
      ? { router }
      : {
          router,
          telemetry: createTelemetry({
            serviceName: 'bench',
            sampling: { ratio },
          }),
        };
  const app = createApp(options);
  app.get('/hello', (ctx) => {
    ctx.json({ ok: true });
  });
  await app.ready();
  return app;
}

async function drive(app, count) {
  const retained = new Array(count);
  for (let i = 0; i < count; i++) {
    retained[i] = await app.fetch(new Request('http://localhost/hello'));
  }
  let kept = 0;
  for (let i = 0; i < count; i++) {
    kept += retained[i].status === 200 ? 1 : 0;
  }
  if (kept !== count) {
    throw new Error(`expected ${count} x 200 responses, got ${kept}`);
  }
}

async function measureOnce(ratio) {
  const app = await buildApp(ratio);
  await drive(app, WARMUP);

  const gcMode = forceGc();
  if (gcMode === null) {
    throw new Error(
      'telemetry-alloc-probe requires GC control (node --expose-gc or Bun.gc).'
    );
  }

  const before = heapUsed();
  await drive(app, N);
  const after = heapUsed();
  await app.close();

  return {
    bytesPerOp: (after - before) / N,
    heapDelta: after - before,
    gcMode,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

async function measureMode(mode) {
  const samples = [];
  let gcMode = null;
  for (let i = 0; i < RUNS; i++) {
    const sample = await measureOnce(mode.ratio);
    samples.push(sample.bytesPerOp);
    gcMode = sample.gcMode;
  }
  return {
    id: mode.id,
    ratio: mode.ratio,
    runs: RUNS,
    n: N,
    warmup: WARMUP,
    bytesPerOp: {
      samples,
      median: median(samples),
      min: Math.min(...samples),
      max: Math.max(...samples),
    },
    gcMode,
  };
}

async function main() {
  const modes = [];
  for (const mode of MODES) {
    modes.push(await measureMode(mode));
  }

  const off = modes.find((m) => m.id === 'off');
  const unsampledHeavy = modes.find((m) => m.id === 'ratio-0.01');
  const full = modes.find((m) => m.id === 'ratio-1.0');

  const report = {
    schema: 'nextrush-telemetry-alloc-probe/v1',
    runtime: runtimeLabel(),
    measuredAt: new Date().toISOString(),
    modes,
    deltas: {
      ratio001_minus_off_bytesPerOp:
        unsampledHeavy && off
          ? unsampledHeavy.bytesPerOp.median - off.bytesPerOp.median
          : null,
      ratio1_minus_off_bytesPerOp:
        full && off ? full.bytesPerOp.median - off.bytesPerOp.median : null,
    },
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((err) => {
  process.stderr.write(`${String(err?.stack ?? err)}\n`);
  process.exit(1);
});
