import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseSmapsRollup, parseTraceGcOutput } from '../../measure/xray-parsers.js';
import { normalizeGcPassRow } from '../../measure/optional-passes.js';

test('parseTraceGcOutput aggregates totalAllocatedBytes, totalPromotedBytes, and per-request rates', () => {
  const stderr = [
    'GC: {"gc":"s","pause":1.2,"allocated":1048576,"promoted":131072,"reason":"allocation failure"}',
    'GC: {"gc":"mc","pause":4.8,"allocated":2097152,"promoted":262144,"reason":"mark-sweep"}',
  ].join('\n');

  const res = parseTraceGcOutput(stderr, 10_000);
  assert.equal(res.totalEvents, 2);
  assert.equal(res.totalAllocatedBytes, 3_145_728);
  assert.equal(res.totalPromotedBytes, 393_216);
  assert.equal(res.bytesAllocatedPerReq, 314.6);
  assert.equal(res.bytesPromotedPerReq, 39.3);

  const noReqs = parseTraceGcOutput(stderr, 0);
  assert.equal(noReqs.bytesAllocatedPerReq, null);
  assert.equal(noReqs.bytesPromotedPerReq, null);
});

test('parseSmapsRollup preserves privateCleanKb and computes ussKb = privateCleanKb + privateDirtyKb', () => {
  const sample = [
    '555555554000-7ffffffff000 ---p 00000000 00:00 0 [rollup]',
    'Rss:               51200 kB',
    'Pss:               42000 kB',
    'Private_Clean:      2400 kB',
    'Private_Dirty:     36000 kB',
    'Anonymous:         35800 kB',
    'Swap:                  0 kB',
  ].join('\n');

  const parsed = parseSmapsRollup(sample);
  assert.equal(parsed.rssKb, 51200);
  assert.equal(parsed.pssKb, 42000);
  assert.equal(parsed.privateCleanKb, 2400);
  assert.equal(parsed.privateDirtyKb, 36000);
  assert.equal(parsed.ussKb, 38400);
});

test('normalizeGcPassRow marks non-Node runtimes as unsupported with null counts instead of fake 0', () => {
  const bunRow = normalizeGcPassRow({
    frameworkId: 'nextrush-bun',
    framework: 'NextRush Bun',
    runtime: 'bun',
    scenarioId: 'hello-world',
    connections: 64,
    gc: null,
    rssPeak: '34.5 MB',
  });
  assert.equal(bunRow.gcStatus, 'unsupported');
  assert.equal(bunRow.count, null);
  assert.equal(bunRow.scavenges, null);
  assert.equal(bunRow.markCompacts, null);
  assert.equal(bunRow.totalPauseMs, null);
  assert.equal(bunRow.maxPauseMs, null);

  const nodeRow = normalizeGcPassRow({
    frameworkId: 'nextrush-node',
    framework: 'NextRush v4',
    runtime: 'node',
    scenarioId: 'hello-world',
    connections: 64,
    gc: { count: 5, scavenges: 4, markCompacts: 1, totalPauseMs: 9.5, avgPauseMs: 1.9, maxPauseMs: 4.1 },
    rssPeak: '48.0 MB',
  });
  assert.equal(nodeRow.gcStatus, 'measured');
  assert.equal(nodeRow.count, 5);
});
