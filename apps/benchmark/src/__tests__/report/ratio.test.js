import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  bootstrapGeomean,
  bootstrapRatio,
  crossesOne,
  hashSeed,
  seededRandom,
} from '../../report/ratio.js';

test('seededRandom is deterministic and stays in [0, 1)', () => {
  const a = seededRandom(42);
  const b = seededRandom(42);
  const first = Array.from({ length: 50 }, () => a());
  const second = Array.from({ length: 50 }, () => b());

  assert.deepEqual(first, second);
  assert.ok(first.every((v) => v >= 0 && v < 1));
  assert.notDeepEqual(first, Array.from({ length: 50 }, seededRandom(43)));
});

test('hashSeed maps the same text to the same seed and different text to different seeds', () => {
  assert.equal(hashSeed('a|b|64'), hashSeed('a|b|64'));
  assert.notEqual(hashSeed('a|b|64'), hashSeed('a|b|65'));
});

test('bootstrapRatio: a clearly faster numerator has a CI entirely above 1.0', () => {
  const ci = bootstrapRatio([105, 100, 98, 102, 101], [50, 51, 49, 50, 52], { seed: 1 });

  assert.equal(ci.resolved, true);
  assert.ok(ci.ratio > 1.9 && ci.ratio < 2.1, `ratio ${ci.ratio}`);
  assert.ok(ci.lo > 1, `lo ${ci.lo}`);
  assert.ok(ci.hi >= ci.ratio && ci.lo <= ci.ratio);
  assert.equal(crossesOne(ci), false);
});

test('bootstrapRatio: two noisy samples of the same population cross 1.0', () => {
  const ci = bootstrapRatio([100, 130, 80, 120, 70], [105, 75, 125, 90, 115], { seed: 7 });

  assert.equal(ci.resolved, true);
  assert.ok(ci.lo < 1 && ci.hi > 1, `CI ${ci.lo}..${ci.hi}`);
  assert.equal(crossesOne(ci), true);
});

test('bootstrapRatio: the same inputs and seed always give the same interval', () => {
  const args = [[10, 12, 11, 13], [9, 8, 10, 9], { seed: 99 }];
  assert.deepEqual(bootstrapRatio(...args), bootstrapRatio(...args));
});

test('bootstrapRatio: fewer than two runs on either side is unresolved, never a confident interval', () => {
  const single = bootstrapRatio([100], [50, 50, 50], { seed: 1 });
  assert.equal(single.resolved, false);
  assert.equal(single.lo, null);
  assert.equal(single.hi, null);
  assert.equal(single.ratio, 2);
  assert.equal(crossesOne(single), true);

  const empty = bootstrapRatio([], [1, 2], { seed: 1 });
  assert.equal(empty.resolved, false);
  assert.equal(empty.ratio, null);
});

test('bootstrapRatio: a zero denominator yields no ratio instead of Infinity', () => {
  const ci = bootstrapRatio([5, 6, 7], [0, 0, 0], { seed: 1 });
  assert.equal(ci.ratio, null);
  assert.equal(ci.resolved, false);
});

test('bootstrapRatio: a constant ratio collapses the interval onto it', () => {
  const ci = bootstrapRatio([90, 90, 90], [100, 100, 100], { seed: 3 });
  assert.equal(ci.ratio, 0.9);
  assert.equal(ci.lo, 0.9);
  assert.equal(ci.hi, 0.9);
});

test('bootstrapGeomean: geometric mean of per-cell ratios, with an interval', () => {
  const cells = [
    { num: [80, 80, 80], den: [100, 100, 100] },
    { num: [50, 50, 50], den: [100, 100, 100] },
  ];
  const ci = bootstrapGeomean(cells, { seed: 5 });

  assert.equal(ci.resolved, true);
  assert.ok(Math.abs(ci.ratio - Math.sqrt(0.8 * 0.5)) < 1e-9);
  assert.ok(Math.abs(ci.lo - ci.ratio) < 1e-9 && Math.abs(ci.hi - ci.ratio) < 1e-9);
  assert.equal(ci.cells, 2);
});

test('bootstrapGeomean: one unresolvable cell keeps the point estimate but drops the interval', () => {
  const ci = bootstrapGeomean(
    [
      { num: [80, 82, 81], den: [100, 101, 99] },
      { num: [50], den: [100] },
    ],
    { seed: 5 }
  );

  assert.equal(ci.resolved, false);
  assert.equal(ci.lo, null);
  assert.equal(ci.hi, null);
  assert.ok(ci.ratio > 0 && ci.ratio < 1);
  assert.equal(ci.cells, 2);
});

test('bootstrapGeomean: no usable cells gives no ratio', () => {
  const ci = bootstrapGeomean([], { seed: 1 });
  assert.equal(ci.ratio, null);
  assert.equal(ci.resolved, false);
  assert.equal(ci.cells, 0);
});
