import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePerfStatCsv } from '../perf-stat.js';

test('parsePerfStatCsv parses counters, computes IPC, miss rates, and ignores unsupported lines', () => {
  const sampleCsv = [
    '30.77,msec,task-clock:u,30773794,100.00,,',
    '4,,context-switches:u,30773794,100.00,,',
    '3548,,page-faults:u,30773794,100.00,,',
    '50000000,,cycles:u,20816190,67.00,,',
    '100000000,,instructions:u,25774344,83.00,,',
    '10000000,,branches:u,25787578,83.00,,',
    '250000,,branch-misses:u,25895777,84.00,,',
    '1000000,,cache-references:u,25244468,82.00,,',
    '50000,,cache-misses:u,25351163,82.00,,',
    '<not supported>,,L1-dcache-load-misses:u,0,100.00,,',
  ].join('\n');

  const res = parsePerfStatCsv(sampleCsv, 100_000);
  assert.equal(res.taskClockMs, 30.77);
  assert.equal(res.cycles, 50_000_000);
  assert.equal(res.instructions, 100_000_000);
  assert.equal(res.ipc, 2);
  assert.equal(res.cacheMissPct, 5);
  assert.equal(res.branchMissPct, 2.5);
  assert.equal(res.contextSwitches, 4);
  assert.equal(res.pageFaults, 3548);
  assert.equal(res.cyclesPerReq, 500);
  assert.equal(res.instructionsPerReq, 1000);
});
