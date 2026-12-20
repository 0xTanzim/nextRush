import assert from 'node:assert/strict';
import { test } from 'node:test';

import { insertRun, openLedger, queryRuns, rowFromXray } from '../../ledger/ledger.js';

test('ledger stores X-Ray rows in SQLite and filters by runtime, scenario, and tier', () => {
  const db = openLedger(':memory:');
  try {
    const id1 = insertRun(
      db,
      rowFromXray(
        {
          timestamp: '2026-12-20T05:00:00Z',
          git: { commit: 'abc1234', dirty: false },
          runtime: 'node',
          runtimeVersion: 'v26.15.1',
          target: 'node/nextrush-v4.js',
          scenario: 'hello-world',
          verdictClass: 'VERDICT_ELIGIBLE',
          governor: ['powersave'],
          host: { noTurbo: '0', loadAvgStart: 0.3, distFingerprint: 'deadbeef1234' },
          pinning: { server: '3,7', client: '1,2' },
          passes: {
            wire: { wrk: { rps: 42500 }, oha: { latency: { p50: '0.9ms', p99: '2.1ms', p999: '3.8ms' }, p95Ms: 1.5, clientCpuPct: 35 }, serverCpuUsPerReq: 19.2, interference: { clientSiblingNoisePct: 4.1 } },
            pmu: { instructionsPerReq: 43000, cyclesPerReq: 48500, ipc: 0.89, l1iLoadMissesPerReq: 4500, minMuxPct: 95, tma: { retiringPct: 20.6, badSpecPct: 1.2, frontendBoundPct: 68.1, backendBoundPct: 10.1 } },
            mem: { gc: { minorCount: 544, totalPauseMs: 96.7, maxPauseMs: 3.8 }, eventLoop: { p99Ms: 21.7 }, smapsAfter: { privateDirtyKb: 45408 } },
          },
        },
        '/tmp/xray-1/xray.json'
      )
    );
    const id2 = insertRun(
      db,
      rowFromXray({
        runtime: 'bun',
        scenario: 'hello-world',
        verdictClass: 'SMOKE_ONLY',
        passes: { wire: { wrk: { rps: 82000 } } },
      })
    );
    assert.ok(id2 > id1);

    const nodeRows = queryRuns(db, { rt: 'node', scenario: 'hello-world', tier: 'VERDICT_ELIGIBLE', limit: 10 });
    assert.equal(nodeRows.length, 1);
    assert.equal(nodeRows[0].rps, 42500);
    assert.equal(nodeRows[0].p99_ms, 2.1);
    assert.equal(nodeRows[0].tma_frontend_pct, 68.1);
    assert.equal(nodeRows[0].min_mux_pct, 95);
    assert.equal(nodeRows[0].client_sibling_noise_pct, 4.1);
    assert.equal(nodeRows[0].dist_fingerprint, 'deadbeef1234');

    const all = queryRuns(db, { limit: 10 });
    assert.equal(all.length, 2);
  } finally {
    db.close();
  }
});
