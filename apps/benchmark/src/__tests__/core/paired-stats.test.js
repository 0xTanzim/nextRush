import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createSeededRng, pairedBootstrapCI } from '../../core/paired-stats.js';

test('createSeededRng is deterministic for the same seed', () => {
  const a = createSeededRng(1337);
  const b = createSeededRng(1337);
  const c = createSeededRng(42);
  const seqA = [a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b()];
  const seqC = [c(), c(), c(), c()];
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  for (const v of seqA) assert.ok(v >= 0 && v < 1);
});

test('pairedBootstrapCI negative control (A vs A) yields CI containing 0 and exact zero delta', () => {
  const a = [42100, 42250, 41980, 42310, 42090];
  const res = pairedBootstrapCI(a, [...a], { iterations: 2000, seed: 7 });
  assert.equal(res.n, 5);
  assert.equal(res.medianDelta, 0);
  assert.equal(res.medianDeltaPct, 0);
  assert.equal(res.ciLow, 0);
  assert.equal(res.ciHigh, 0);
  assert.equal(res.containsZero, true);
});

test('pairedBootstrapCI detects consistent higher-is-better win and lower-is-better p99 win', () => {
  const baseRps = [40000, 40200, 39900, 40100, 40300];
  const candRps = [42000, 42150, 41850, 42050, 42250];
  const winRps = pairedBootstrapCI(baseRps, candRps, { iterations: 2000, seed: 99, direction: 'higher' });
  assert.ok(winRps.medianDeltaPct > 4.5);
  assert.ok(winRps.ciLowPct > 4.0);
  assert.equal(winRps.containsZero, false);
  assert.equal(winRps.signConsistency, 1);

  const baseP99 = [2.5, 2.6, 2.4, 2.55, 2.45];
  const candP99 = [1.9, 2.0, 1.85, 1.95, 1.9];
  const winLat = pairedBootstrapCI(baseP99, candP99, { iterations: 2000, seed: 99, direction: 'lower' });
  assert.ok(winLat.medianDelta < -0.5);
  assert.ok(winLat.ciHigh < 0);
  assert.equal(winLat.containsZero, false);
  assert.equal(winLat.signConsistency, 1);
});

test('pairedBootstrapCI throws loudly on empty, mismatched, non-finite, or zero baseline', () => {
  assert.throws(() => pairedBootstrapCI([], []), /empty/i);
  assert.throws(() => pairedBootstrapCI([1, 2], [1]), /length/i);
  assert.throws(() => pairedBootstrapCI([1, Number.NaN], [1, 2]), /finite/i);
  assert.throws(() => pairedBootstrapCI([0, 0], [1, 2]), /baseline median/i);
});
