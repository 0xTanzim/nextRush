import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveRatioWithOneShotRetry } from '../ratio-retry.mjs';

test('keeps the first ratio when it is within max', () => {
  const rows = [];
  let remeasureCalls = 0;
  const ratio = resolveRatioWithOneShotRetry({
    name: 'inproc.post.nextrush.vs_hono',
    firstRatio: 1.6,
    max: 1.7,
    remeasure: () => {
      remeasureCalls += 1;
      return 1.9;
    },
    row: (kind, name, shown, note) => {
      rows.push({ kind, name, shown, note });
    },
  });
  assert.equal(ratio, 1.6);
  assert.equal(remeasureCalls, 0);
  assert.deepEqual(rows, []);
});

test('remeasures once when the first ratio exceeds max and gates on the better sample', () => {
  const rows = [];
  let remeasureCalls = 0;
  const ratio = resolveRatioWithOneShotRetry({
    name: 'inproc.post.nextrush.vs_hono',
    firstRatio: 1.75,
    max: 1.7,
    remeasure: () => {
      remeasureCalls += 1;
      return 1.52;
    },
    row: (kind, name, shown, note) => {
      rows.push({ kind, name, shown, note });
    },
  });
  assert.equal(ratio, 1.52);
  assert.equal(remeasureCalls, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'WARN');
  assert.equal(rows[0].name, 'inproc.post.nextrush.vs_hono.retry');
  assert.match(String(rows[0].shown), /1\.75 -> 1\.52/);
  assert.match(String(rows[0].shown), /best of/);
});

test('keeps the first ratio when retry is worse so one noisy high sample cannot force a fail', () => {
  const rows = [];
  const ratio = resolveRatioWithOneShotRetry({
    name: 'cold.n1000.vs_hono',
    firstRatio: 1.61,
    max: 1.5,
    remeasure: () => 1.9,
    row: (kind, name, shown) => {
      rows.push({ kind, name, shown });
    },
  });
  assert.equal(ratio, 1.61);
  assert.match(String(rows[0].shown), /1\.61 -> 1\.9/);
  assert.match(String(rows[0].shown), /best of/);
});

test('keeps the first ratio when retry is non-finite', () => {
  const rows = [];
  const ratio = resolveRatioWithOneShotRetry({
    name: 'inproc.post.nextrush.vs_hono',
    firstRatio: 1.75,
    max: 1.7,
    remeasure: () => Number.NaN,
    row: (kind, name, shown) => {
      rows.push({ kind, name, shown });
    },
  });
  assert.equal(ratio, 1.75);
  assert.equal(rows[0].kind, 'WARN');
  assert.match(String(rows[0].shown), /kept/);
});

test('skips retry when max is undefined', () => {
  let remeasureCalls = 0;
  const ratio = resolveRatioWithOneShotRetry({
    name: 'inproc.post.nextrush.vs_hono',
    firstRatio: 9,
    max: undefined,
    remeasure: () => {
      remeasureCalls += 1;
      return 1;
    },
    row: () => {},
  });
  assert.equal(ratio, 9);
  assert.equal(remeasureCalls, 0);
});
