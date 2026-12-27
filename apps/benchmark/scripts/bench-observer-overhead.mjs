#!/usr/bin/env node

import { parseArgs } from '../src/core/args.js';
import { OBSERVER_OVERHEAD_BUDGET } from '../src/core/policy.js';
import { evaluateObserverCalibration } from '../src/measure/memory-providers.js';
import { createTelemetryCoordinator } from '../src/measure/telemetry-coordinator.js';

const FLAGS = { values: ['pairs', 'ticks'], booleans: ['json', 'help'] };
const args = parseArgs(process.argv.slice(2), FLAGS);

if (args.help === true) {
  process.stdout.write(
    'Usage: node scripts/bench-observer-overhead.mjs [--pairs N] [--ticks N] [--json]\n' +
      'Measures telemetry coordinator self-overhead (tick CPU + heap delta) against OBSERVER_OVERHEAD_BUDGET.\n'
  );
  process.exit(0);
}

const pairs = Math.max(3, Number.parseInt(String(args.pairs ?? '5'), 10) || 5);
const ticks = Math.max(10, Number.parseInt(String(args.ticks ?? '20'), 10) || 20);

function syntheticWork(iterations = 100_000) {
  const start = performance.now();
  let acc = 0;
  for (let i = 0; i < iterations; i++) acc += (i * 3) & 255;
  const elapsedMs = Math.max(0.05, performance.now() - start);
  return { rps: Math.round((iterations / elapsedMs) * 1000), acc };
}

const offRps = [];
const onRps = [];
const tickAvgUs = [];
const tickP99Us = [];
const heapDeltasMb = [];

for (let p = 0; p < pairs; p++) {
  offRps.push(syntheticWork().rps);

  const heapBefore = process.memoryUsage().heapUsed;
  const coord = createTelemetryCoordinator({ serverPid: process.pid, intervalMs: 500, smapsIntervalMs: 2000 });
  coord.beginCell(`pair-${p}`);
  for (let t = 0; t < ticks; t++) {
    await coord.sampleNow();
  }
  const onWork = syntheticWork();
  const cell = await coord.endCell(`pair-${p}`);
  await coord.stopAndDrain();
  const heapAfter = process.memoryUsage().heapUsed;

  onRps.push(onWork.rps);
  tickAvgUs.push(cell.observerTickCpuUs.avg);
  tickP99Us.push(cell.observerTickCpuUs.p99);
  heapDeltasMb.push(Math.round(((heapAfter - heapBefore) / (1024 * 1024)) * 100) / 100);
}

const calibration = evaluateObserverCalibration({
  offRps,
  onRps,
  maxOverheadPct: OBSERVER_OVERHEAD_BUDGET.maxRpsDropCiHighPct,
  observerName: 'telemetry_coordinator',
});

const meanTickUs = Math.round(tickAvgUs.reduce((a, b) => a + b, 0) / tickAvgUs.length);
const maxP99TickUs = Math.max(...tickP99Us);
const meanHeapDeltaMb = Math.round((heapDeltasMb.reduce((a, b) => a + b, 0) / heapDeltasMb.length) * 100) / 100;

const summary = {
  budget: OBSERVER_OVERHEAD_BUDGET,
  pairs,
  ticks,
  calibration,
  observerTickCpuUs: { meanAvg: meanTickUs, maxP99: maxP99TickUs },
  meanHeapDeltaMb,
  note: 'Micro-synthetic work + live host power/boottime sampling; pair with real HTTP fixture before publish claims.',
};

if (args.json === true) {
  process.stdout.write(`${JSON.stringify(summary)}\n`);
} else {
  process.stdout.write(
    `Observer calibration (${pairs} pairs x ${ticks} ticks):\n` +
      `  overheadPct: ${calibration.overheadPct}% (CI: ${calibration.ciLowPct}%..${calibration.ciHighPct}%, max ${OBSERVER_OVERHEAD_BUDGET.maxRpsDropCiHighPct}%)\n` +
      `  tick CPU us: mean=${meanTickUs}us, maxP99=${maxP99TickUs}us\n` +
      `  heap delta:  ${meanHeapDeltaMb} MB\n`
  );
}
