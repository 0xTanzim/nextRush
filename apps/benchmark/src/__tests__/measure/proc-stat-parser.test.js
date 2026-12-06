import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readFileSync } from 'node:fs';

import { parseProcStatTicks } from '../../measure/metrics.js';

function statLine(comm, { utime, stime }) {
  const afterComm = ['S', '1', '1', '1', '0', '-1', '4194560', '100', '0', '0', '0', String(utime), String(stime), '0', '0', '20', '0', '1', '0', '12345', '1000000', '500'];
  return `4242 (${comm}) ${afterComm.join(' ')}\n`;
}

test('M4: parses utime and stime for an ordinary process name', () => {
  assert.deepEqual(parseProcStatTicks(statLine('node', { utime: 120, stime: 30 })), { utime: 120, stime: 30, ticks: 150 });
});

test('M4: a process name containing spaces does not shift the fields', () => {
  assert.equal(parseProcStatTicks(statLine('HTTP Server', { utime: 120, stime: 30 })).ticks, 150);
  assert.equal(parseProcStatTicks(statLine('tokio runtime worker', { utime: 7, stime: 3 })).ticks, 10);
});

test('M4: a process name containing parentheses is split on the LAST closing parenthesis', () => {
  assert.equal(parseProcStatTicks(statLine('a) b', { utime: 11, stime: 4 })).ticks, 15);
  assert.equal(parseProcStatTicks(statLine('(x) (y)', { utime: 2, stime: 1 })).ticks, 3);
});

test('M4: malformed input is rejected rather than turned into NaN ticks', () => {
  for (const bad of ['', 'garbage', '1 (node)', '1 (node) S 1 2']) {
    assert.equal(parseProcStatTicks(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('M4: agrees with the kernel for this very process, whatever its name', () => {
  const parsed = parseProcStatTicks(readFileSync('/proc/self/stat', 'utf8'));
  assert.ok(parsed && Number.isInteger(parsed.ticks) && parsed.ticks >= 0);
});
