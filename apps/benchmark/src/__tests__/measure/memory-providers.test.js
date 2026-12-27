import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BunMemoryProvider,
  NodeMemoryProvider,
  analyzeSoakMemorySeries,
  computeObserverOverhead,
  evaluateObserverCalibration,
} from '../../measure/memory-providers.js';

test('NodeMemoryProvider preserves arrayBuffers subset of external without double-counting', () => {
  const snap = NodeMemoryProvider.collectSnapshot(
    {
      rss: 60_000_000,
      heapTotal: 25_000_000,
      heapUsed: 18_000_000,
      external: 4_000_000,
      arrayBuffers: 1_500_000,
    },
    {
      malloced_memory: 500_000,
      peak_malloced_memory: 900_000,
      heap_size_limit: 4_000_000_000,
      total_available_size: 3_900_000_000,
    }
  );
  assert.equal(snap.externalBytes, 4_000_000);
  assert.equal(snap.arrayBuffersBytes, 1_500_000);
  assert.equal(snap.externalExclusiveOfArrayBuffersBytes, 2_500_000);
  assert.equal(snap.arrayBuffersSubsetOfExternal, true);
  assert.equal(snap.heapUsedBytes, 18_000_000);
  assert.equal(snap.peakMallocedMemoryBytes, 900_000);
});

test('BunMemoryProvider uses Bun.nanoseconds (never Bun.nanotime) and keeps heapStats out of polling intervals', () => {
  const script = BunMemoryProvider.generatePreloadScript();
  assert.match(script, /Bun\.nanoseconds\(\)/);
  assert.ok(!script.includes('Bun.nanotime'), 'Bun.nanotime does not exist on Bun 1.5.0');
  assert.match(script, /memoryUsage\(\)/);
  const intervalBlock = script.match(/setInterval\([\s\S]*?\n\}\s*,/)?.[0] ?? '';
  assert.ok(!intervalBlock.includes('heapStats'), 'expensive bun:jsc.heapStats() must NEVER run inside interval timer');

  const snap = BunMemoryProvider.collectSnapshot({
    current: 30_000_000,
    peak: 36_000_000,
    currentCommit: 40_000_000,
    peakCommit: 44_000_000,
    pageFaults: 12,
  });
  assert.equal(snap.currentBytes, 30_000_000);
  assert.equal(snap.peakBytes, 36_000_000);
  assert.equal(snap.gc.status, 'unsupported');
  assert.equal(snap.gc.value, null);
});

test('analyzeSoakMemorySeries models non-linear retention and refuses to call short positive slope a confirmed leak', () => {
  const shortSamples = [
    { elapsedSec: 0, rssKb: 40000 },
    { elapsedSec: 5, rssKb: 44000 },
    { elapsedSec: 10, rssKb: 46000 },
    { elapsedSec: 15, rssKb: 47500 },
    { elapsedSec: 20, rssKb: 48500 },
    { elapsedSec: 25, rssKb: 49200 },
    { elapsedSec: 30, rssKb: 49800 },
  ];
  const shortRes = analyzeSoakMemorySeries(shortSamples, {
    vmHwmKb: 52000,
    requestCount: 1_000_000,
    durationSec: 30,
  });
  assert.equal(shortRes.status, 'measured');
  assert.equal(shortRes.idleSettledKb, 40000);
  assert.equal(shortRes.peakKb, 49800);
  assert.equal(shortRes.vmHwmKb, 52000);
  assert.equal(shortRes.assessment, 'short_window_growth_unconfirmed');
  assert.ok(shortRes.slopeKbPerMin > 0);

  const longFlat = Array.from({ length: 13 }, (_, i) => ({
    elapsedSec: i * 15,
    rssKb: 50000 + (i % 2 === 0 ? 50 : -50),
  }));
  const flatRes = analyzeSoakMemorySeries(longFlat, {
    vmHwmKb: 51000,
    requestCount: 5_000_000,
    durationSec: 180,
  });
  assert.equal(flatRes.plateauReached, true);
  assert.equal(flatRes.assessment, 'plateau_stable');
});

test('computeObserverOverhead quantifies Pass 4 vs Pass 1 RPS overhead accurately', () => {
  const ok = computeObserverOverhead({ baselineRps: 50_000, observedRps: 47_500, maxOverheadPct: 15 });
  assert.equal(ok.status, 'measured');
  assert.equal(ok.overheadPct, 5);
  assert.equal(ok.withinBudget, true);

  const high = computeObserverOverhead({ baselineRps: 50_000, observedRps: 35_000, maxOverheadPct: 15 });
  assert.equal(high.overheadPct, 30);
  assert.equal(high.withinBudget, false);

  const missing = computeObserverOverhead({ baselineRps: null, observedRps: 40_000 });
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.overheadPct, null);
});

test('evaluateObserverCalibration computes paired ON/OFF bootstrap overhead CI and rejects <3 pairs', () => {
  const tooFew = evaluateObserverCalibration({ offRps: [40000, 40500], onRps: [38000, 38200] });
  assert.equal(tooFew.status, 'unavailable');
  assert.equal(tooFew.overheadPct, null);

  const cal = evaluateObserverCalibration({
    observerName: 'node_trace_gc_and_elu',
    offRps: [45000, 45200, 44900, 45100, 45300],
    onRps: [42800, 42900, 42700, 42950, 43050],
    maxOverheadPct: 10,
    seed: 7,
  });
  assert.equal(cal.status, 'measured');
  assert.equal(cal.method, 'paired_on_off_bootstrap');
  assert.equal(cal.observerName, 'node_trace_gc_and_elu');
  assert.ok(cal.overheadPct > 4 && cal.overheadPct < 6);
  assert.equal(cal.withinBudget, true);
  assert.equal(cal.containsZero, false);
});
