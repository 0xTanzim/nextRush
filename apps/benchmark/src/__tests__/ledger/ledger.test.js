import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'node:sqlite';
import { test } from 'node:test';

import {
  LEDGER_SCHEMA_VERSION,
  createBufferedRunWriter,
  exportLedgerJsonl,
  insertRun,
  openLedger,
  pruneLedgerRuns,
  queryRuns,
  rowFromXray,
  verifyLedgerIntegrity,
} from '../../ledger/ledger.js';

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
          target: 'node/nextrush-node.js',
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

test('ledger.js uses Node 26 Database (never deprecated DatabaseSync)', () => {
  const src = readFileSync(new URL('../../ledger/ledger.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('DatabaseSync'), 'ledger.js must not import deprecated DatabaseSync');
  assert.match(src, /import\s*\{\s*Database\s*\}\s*from\s*'node:sqlite'/);
});

test('ledger migrates an existing v1 database idempotently to v2 normalized schema and passes integrity check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-ledger-mig-'));
  const dbPath = join(dir, 'ledger.sqlite');
  try {
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE perf_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        source TEXT NOT NULL,
        runtime TEXT NOT NULL,
        scenario TEXT NOT NULL,
        rps REAL
      );
      INSERT INTO perf_runs (created_at, source, runtime, scenario, rps) VALUES ('2026-12-01T00:00:00Z', 'xray', 'node', 'hello-world', 41000);
    `);
    legacy.close();

    const db = openLedger(dbPath);
    const migrations = db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all();
    assert.equal(migrations[migrations.length - 1].version, LEDGER_SCHEMA_VERSION);
    assert.ok(LEDGER_SCHEMA_VERSION >= 2);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    for (const expected of [
      'perf_runs',
      'perf_trials',
      'perf_metrics',
      'perf_samples',
      'perf_histograms',
      'perf_environment',
      'perf_artifacts',
      'perf_events',
    ]) {
      assert.ok(tables.includes(expected), `missing normalized table ${expected}`);
    }

    const legacyRows = queryRuns(db, { limit: 10 });
    assert.equal(legacyRows.length, 1);
    assert.equal(legacyRows[0].rps, 41000);
    assert.equal(verifyLedgerIntegrity(db).ok, true);
    db.close();

    const dbAgain = openLedger(dbPath);
    assert.equal(dbAgain.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get().c, migrations.length);
    dbAgain.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createBufferedRunWriter buffers in memory and flushes all normalized records in one transaction after load', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-ledger-buf-'));
  const dbPath = join(dir, 'ledger.sqlite');
  try {
    const writer = createBufferedRunWriter(dbPath);
    writer.setRun({
      created_at: '2026-12-20T16:00:00Z',
      source: 'xray',
      runtime: 'node',
      scenario: 'realistic-api',
      rps: 45000,
      manifest_hash: 'abc123',
    });
    writer.addTrial({ pair_index: 1, side: 'after', metric: 'cyc', value: 4100 });
    writer.addMetric({ name: 'rss_peak', status: 'measured', value: 52428800, unit: 'bytes', source: 'cgroup_v2' });
    writer.addSample({ ts_ms: 1000, kind: 'rss_kb', value: 48000 });
    writer.addHistogram({ driver: 'oha', bucket_ms: 1.0, count: 12000, scope: 'success' });
    writer.setEnvironment({ kernel: '7.3.9', cpu_model: 'i5-8300H', governor: 'powersave' });
    writer.addArtifact({ kind: 'xray_json', path: '/tmp/xray.json' });
    writer.addEvent({ kind: 'observer_overhead', payload: { overheadPct: 4.2 } });

    assert.equal(writer.flushed, false);
    const { runId } = writer.flush();
    assert.equal(writer.flushed, true);
    assert.ok(runId >= 1);

    const db = openLedger(dbPath);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_trials WHERE run_id = ?').get(runId).c, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_metrics WHERE run_id = ?').get(runId).c, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_samples WHERE run_id = ?').get(runId).c, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_histograms WHERE run_id = ?').get(runId).c, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_environment WHERE run_id = ?').get(runId).c, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_artifacts WHERE run_id = ?').get(runId).c, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM perf_events WHERE run_id = ?').get(runId).c, 1);

    const jsonl = exportLedgerJsonl(db, { table: 'perf_runs' });
    assert.equal(jsonl.trim().split('\n').length, 1);
    assert.equal(JSON.parse(jsonl.trim()).manifest_hash, 'abc123');

    const pruned = pruneLedgerRuns(db, { maxRuns: 0 });
    assert.equal(pruned.deletedRuns, 1);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
