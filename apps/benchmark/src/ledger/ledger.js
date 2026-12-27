import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Database } from 'node:sqlite';

import { RESULTS_DIR } from '../core/paths.js';
import { parseLatencyToMs } from '../core/stats.js';

export const DEFAULT_LEDGER_PATH = join(RESULTS_DIR, 'ledger.sqlite');
export const LEDGER_SCHEMA_VERSION = 3;

const ALLOWED_EXPORT_TABLES = new Set([
  'perf_runs',
  'perf_trials',
  'perf_metrics',
  'perf_samples',
  'perf_histograms',
  'perf_environment',
  'perf_artifacts',
  'perf_events',
]);

const MIGRATIONS = [
  {
    version: 1,
    name: 'create_perf_runs_v1',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS perf_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL,
          source TEXT NOT NULL,
          commit_sha TEXT,
          git_dirty INTEGER,
          dist_fingerprint TEXT,
          runtime TEXT NOT NULL,
          runtime_version TEXT,
          target TEXT,
          scenario TEXT NOT NULL,
          verdict_tier TEXT,
          governor TEXT,
          no_turbo TEXT,
          host_load REAL,
          server_pin TEXT,
          client_pin TEXT,
          rps REAL,
          p50_ms REAL,
          p95_ms REAL,
          p99_ms REAL,
          p999_ms REAL,
          server_cpu_us REAL,
          insn_per_req REAL,
          cyc_per_req REAL,
          ipc REAL,
          l1i_per_req REAL,
          l1d_per_req REAL,
          llc_per_req REAL,
          dtlb_per_req REAL,
          branch_miss_pct REAL,
          min_mux_pct REAL,
          tma_retiring_pct REAL,
          tma_bad_spec_pct REAL,
          tma_frontend_pct REAL,
          tma_backend_pct REAL,
          gc_minor_count INTEGER,
          gc_pause_ms REAL,
          gc_max_pause_ms REAL,
          elu_p99_ms REAL,
          private_dirty_kb INTEGER,
          cold_start_ms REAL,
          client_cpu_pct REAL,
          client_sibling_noise_pct REAL,
          artifact_path TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_perf_runs_rt_scenario ON perf_runs (runtime, scenario, id DESC);
      `);
    },
  },
  {
    version: 2,
    name: 'create_normalized_tables_v2',
    up(db) {
      const existingCols = new Set(
        db.prepare('PRAGMA table_info(perf_runs)').all().map((c) => c.name)
      );
      if (!existingCols.has('manifest_hash')) {
        db.exec('ALTER TABLE perf_runs ADD COLUMN manifest_hash TEXT;');
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS perf_trials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          pair_index INTEGER,
          side TEXT,
          metric TEXT NOT NULL,
          value REAL,
          unit TEXT,
          metadata_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_perf_trials_run ON perf_trials (run_id, pair_index);

        CREATE TABLE IF NOT EXISTS perf_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          value REAL,
          unit TEXT,
          source TEXT,
          scope TEXT,
          limitations_json TEXT,
          error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_perf_metrics_run ON perf_metrics (run_id, name);

        CREATE TABLE IF NOT EXISTS perf_samples (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          ts_ms INTEGER NOT NULL,
          kind TEXT NOT NULL,
          value REAL,
          unit TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_perf_samples_run ON perf_samples (run_id, kind, ts_ms);

        CREATE TABLE IF NOT EXISTS perf_histograms (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          driver TEXT NOT NULL,
          scope TEXT NOT NULL,
          bucket_ms REAL NOT NULL,
          count INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_perf_histograms_run ON perf_histograms (run_id, driver, scope);

        CREATE TABLE IF NOT EXISTS perf_environment (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          kernel TEXT,
          cpu_model TEXT,
          governor TEXT,
          no_turbo TEXT,
          perf_event_paranoid INTEGER,
          telemetry_json TEXT
        );

        CREATE TABLE IF NOT EXISTS perf_artifacts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          path TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS perf_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id INTEGER NOT NULL REFERENCES perf_runs(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          created_at TEXT NOT NULL,
          payload_json TEXT
        );
      `);
    },
  },
  {
    version: 3,
    name: 'add_experiment_hash_v3',
    up(db) {
      const existingCols = new Set(
        db.prepare('PRAGMA table_info(perf_runs)').all().map((c) => c.name)
      );
      if (!existingCols.has('experiment_hash')) {
        db.exec('ALTER TABLE perf_runs ADD COLUMN experiment_hash TEXT;');
      }
    },
  },
];

function applyMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((row) => Number(row.version))
  );
  const recordStmt = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      migration.up(db);
      recordStmt.run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
      }
      throw err;
    }
  }
}

export function openLedger(dbPath = DEFAULT_LEDGER_PATH) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  applyMigrations(db);
  return db;
}

export function rowFromXray(xray, artifactPath = null) {
  const wire = xray?.passes?.wire;
  const pmu = xray?.passes?.pmu;
  const mem = xray?.passes?.mem;
  const osPass = xray?.passes?.os;
  const oha = wire?.oha;
  return {
    created_at: xray?.timestamp ?? new Date().toISOString(),
    source: 'xray',
    commit_sha: xray?.git?.commit ?? null,
    git_dirty: xray?.git?.dirty == null ? null : xray.git.dirty ? 1 : 0,
    dist_fingerprint: xray?.host?.distFingerprint ?? null,
    manifest_hash: xray?.scenarioManifest?.manifestHash ?? null,
    experiment_hash: xray?.experimentManifest?.experimentHash ?? null,
    runtime: xray?.runtime ?? 'unknown',
    runtime_version: xray?.runtimeVersion ?? null,
    target: xray?.target ?? null,
    scenario: xray?.scenario ?? 'unknown',
    verdict_tier: xray?.verdictClass ?? null,
    governor: Array.isArray(xray?.governor) ? [...xray.governor].sort((a, b) => a.localeCompare(b)).join(',') : null,
    no_turbo: xray?.host?.noTurbo ?? null,
    host_load: xray?.host?.loadAvgStart ?? null,
    server_pin: xray?.pinning?.server ?? null,
    client_pin: xray?.pinning?.client ?? null,
    rps: wire?.wrk?.rps ?? null,
    p50_ms: parseLatencyToMs(oha?.latency?.p50),
    p95_ms: typeof oha?.p95Ms === 'number' ? oha.p95Ms : parseLatencyToMs(oha?.latency?.p95),
    p99_ms: parseLatencyToMs(oha?.latency?.p99),
    p999_ms: parseLatencyToMs(oha?.latency?.p999),
    server_cpu_us: wire?.serverCpuUsPerReq ?? null,
    insn_per_req: pmu?.instructionsPerReq ?? null,
    cyc_per_req: pmu?.cyclesPerReq ?? null,
    ipc: pmu?.ipc ?? null,
    l1i_per_req: pmu?.l1iLoadMissesPerReq ?? null,
    l1d_per_req: pmu?.l1dLoadMissesPerReq ?? null,
    llc_per_req: pmu?.llcLoadMissesPerReq ?? null,
    dtlb_per_req: pmu?.dtlbLoadMissesPerReq ?? null,
    branch_miss_pct: pmu?.branchMissPct ?? null,
    min_mux_pct: pmu?.minMuxPct ?? null,
    tma_retiring_pct: pmu?.tma?.retiringPct ?? null,
    tma_bad_spec_pct: pmu?.tma?.badSpecPct ?? null,
    tma_frontend_pct: pmu?.tma?.frontendBoundPct ?? null,
    tma_backend_pct: pmu?.tma?.backendBoundPct ?? null,
    gc_minor_count: mem?.gc?.minorCount ?? null,
    gc_pause_ms: mem?.gc?.totalPauseMs ?? null,
    gc_max_pause_ms: mem?.gc?.maxPauseMs ?? null,
    elu_p99_ms: mem?.eventLoop?.p99Ms ?? null,
    private_dirty_kb: mem?.smapsAfter?.privateDirtyKb ?? null,
    cold_start_ms: osPass?.hyperfine?.medianMs ?? null,
    client_cpu_pct: wire?.oha?.clientCpuPct ?? wire?.wrk?.clientCpuPct ?? pmu?.clientCpuPct ?? null,
    client_sibling_noise_pct: wire?.interference?.clientSiblingNoisePct ?? pmu?.clientSiblingNoisePct ?? null,
    artifact_path: artifactPath,
  };
}

const COLUMNS = [
  'created_at', 'source', 'commit_sha', 'git_dirty', 'dist_fingerprint', 'manifest_hash', 'experiment_hash', 'runtime', 'runtime_version',
  'target', 'scenario', 'verdict_tier', 'governor', 'no_turbo', 'host_load', 'server_pin', 'client_pin',
  'rps', 'p50_ms', 'p95_ms', 'p99_ms', 'p999_ms', 'server_cpu_us', 'insn_per_req', 'cyc_per_req', 'ipc',
  'l1i_per_req', 'l1d_per_req', 'llc_per_req', 'dtlb_per_req', 'branch_miss_pct', 'min_mux_pct',
  'tma_retiring_pct', 'tma_bad_spec_pct', 'tma_frontend_pct', 'tma_backend_pct',
  'gc_minor_count', 'gc_pause_ms', 'gc_max_pause_ms', 'elu_p99_ms', 'private_dirty_kb',
  'cold_start_ms', 'client_cpu_pct', 'client_sibling_noise_pct', 'artifact_path',
];

export function insertRun(db, row) {
  const presentCols = new Set(db.prepare('PRAGMA table_info(perf_runs)').all().map((c) => c.name));
  const cols = COLUMNS.filter((c) => presentCols.has(c));
  const placeholders = cols.map(() => '?').join(', ');
  const stmt = db.prepare(`INSERT INTO perf_runs (${cols.join(', ')}) VALUES (${placeholders})`);
  const res = stmt.run(...cols.map((c) => row[c] ?? null));
  return Number(res.lastInsertRowid);
}

export function createBufferedRunWriter(dbPath = DEFAULT_LEDGER_PATH) {
  let runRow = null;
  let environment = null;
  const trials = [];
  const metrics = [];
  const samples = [];
  const histograms = [];
  const artifacts = [];
  const events = [];
  let flushed = false;

  return {
    get flushed() {
      return flushed;
    },
    setRun(row) {
      runRow = { ...row };
    },
    setEnvironment(env) {
      environment = { ...env };
    },
    addTrial(trial) {
      trials.push(trial);
    },
    addMetric(metric) {
      metrics.push(metric);
    },
    addSample(sample) {
      samples.push(sample);
    },
    addHistogram(histogram) {
      histograms.push(histogram);
    },
    addArtifact(artifact) {
      artifacts.push(artifact);
    },
    addEvent(event) {
      events.push(event);
    },
    flush() {
      if (flushed) throw new Error('Buffered run writer has already been flushed');
      if (!runRow) throw new Error('Buffered run writer requires setRun() before flush()');
      const db = openLedger(dbPath);
      try {
        db.exec('BEGIN IMMEDIATE;');
        const runId = insertRun(db, runRow);

        const trialStmt = db.prepare(
          'INSERT INTO perf_trials (run_id, pair_index, side, metric, value, unit, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const t of trials) {
          trialStmt.run(
            runId,
            t.pair_index ?? null,
            t.side ?? null,
            t.metric,
            t.value ?? null,
            t.unit ?? null,
            t.metadata ? JSON.stringify(t.metadata) : null
          );
        }

        const metricStmt = db.prepare(
          'INSERT INTO perf_metrics (run_id, name, status, value, unit, source, scope, limitations_json, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const m of metrics) {
          metricStmt.run(
            runId,
            m.name,
            m.status,
            typeof m.value === 'number' && Number.isFinite(m.value) ? m.value : null,
            m.unit ?? null,
            m.source ?? null,
            m.scope ?? null,
            m.limitations ? JSON.stringify(m.limitations) : null,
            m.error ?? null
          );
        }

        const sampleStmt = db.prepare(
          'INSERT INTO perf_samples (run_id, ts_ms, kind, value, unit) VALUES (?, ?, ?, ?, ?)'
        );
        for (const s of samples) {
          if (typeof s.ts_ms !== 'number' || !Number.isFinite(s.ts_ms)) {
            throw new TypeError(`perf_sample "${s.kind}" is missing a finite ts_ms`);
          }
          sampleStmt.run(runId, s.ts_ms, s.kind, s.value ?? null, s.unit ?? null);
        }

        const histStmt = db.prepare(
          'INSERT INTO perf_histograms (run_id, driver, scope, bucket_ms, count) VALUES (?, ?, ?, ?, ?)'
        );
        for (const h of histograms) {
          histStmt.run(runId, h.driver, h.scope ?? 'all', h.bucket_ms, h.count);
        }

        if (environment) {
          db.prepare(
            'INSERT INTO perf_environment (run_id, kernel, cpu_model, governor, no_turbo, perf_event_paranoid, telemetry_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(
            runId,
            environment.kernel ?? null,
            environment.cpu_model ?? null,
            environment.governor ?? null,
            environment.no_turbo ?? null,
            environment.perf_event_paranoid ?? null,
            environment.telemetry ? JSON.stringify(environment.telemetry) : null
          );
        }

        const artStmt = db.prepare('INSERT INTO perf_artifacts (run_id, kind, path) VALUES (?, ?, ?)');
        for (const a of artifacts) {
          artStmt.run(runId, a.kind, a.path);
        }

        const evStmt = db.prepare('INSERT INTO perf_events (run_id, kind, created_at, payload_json) VALUES (?, ?, ?, ?)');
        for (const e of events) {
          evStmt.run(
            runId,
            e.kind,
            e.created_at ?? new Date().toISOString(),
            e.payload !== undefined ? JSON.stringify(e.payload) : null
          );
        }

        db.exec('COMMIT;');
        flushed = true;
        return { runId };
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
        }
        throw err;
      } finally {
        db.close();
      }
    },
  };
}

export function recordXrayRun(xray, { dbPath = DEFAULT_LEDGER_PATH, artifactPath = null } = {}) {
  const writer = createBufferedRunWriter(dbPath);
  writer.setRun(rowFromXray(xray, artifactPath));
  if (xray?.host) {
    writer.setEnvironment({
      governor: Array.isArray(xray.governor) ? xray.governor.join(',') : null,
      no_turbo: xray.host.noTurbo ?? null,
      perf_event_paranoid: xray.host.perfCapabilities?.perfEventParanoid ?? null,
      telemetry: xray.host.telemetryDelta ?? null,
    });
  }
  if (artifactPath) {
    writer.addArtifact({ kind: 'xray_json', path: artifactPath });
  }
  const wrk = xray?.passes?.wire?.wrk;
  const oha = xray?.passes?.wire?.oha;
  if (typeof wrk?.rps === 'number' && Number.isFinite(wrk.rps) && wrk.rps >= 0) {
    writer.addMetric({
      name: 'wrk.closed_loop.rps',
      status: 'measured',
      value: wrk.rps,
      unit: 'req/s',
      source: 'wrk',
      scope: 'pass1_closed_loop',
    });
  }
  if (typeof oha?.p95Ms === 'number' && Number.isFinite(oha.p95Ms) && oha.p95Ms >= 0) {
    writer.addMetric({
      name: 'oha.open_loop.p95_ms',
      status: 'measured',
      value: oha.p95Ms,
      unit: 'ms',
      source: 'oha',
      scope: 'pass1_open_loop',
    });
  }
  if (typeof oha?.rps === 'number' && Number.isFinite(oha.rps) && oha.rps >= 0) {
    writer.addMetric({
      name: 'oha.open_loop.rps',
      status: 'measured',
      value: oha.rps,
      unit: 'req/s',
      source: 'oha',
      scope: 'pass1_open_loop',
    });
  }
  const goodput = oha?.rates?.goodputRps;
  if (goodput && typeof goodput === 'object') {
    writer.addMetric({
      name: 'oha.open_loop.goodput_rps',
      status: goodput.status ?? 'unavailable',
      value: typeof goodput.value === 'number' && Number.isFinite(goodput.value) && goodput.value >= 0 ? goodput.value : null,
      unit: goodput.unit ?? 'req/s',
      source: goodput.source ?? 'oha_success_histogram',
      scope: goodput.scope ?? 'pass1_open_loop',
      error: goodput.error ?? null,
    });
  }
  const pmu = xray?.passes?.pmu;
  if (typeof pmu?.cyclesPerReq === 'number' && Number.isFinite(pmu.cyclesPerReq) && pmu.cyclesPerReq >= 0) {
    writer.addMetric({
      name: 'perf.cycles_per_req',
      status: 'measured',
      value: pmu.cyclesPerReq,
      unit: 'cycles/req',
      source: 'perf_stat',
      scope: 'pass2_pmu',
    });
  }
  const ohaSuccessHist = oha?.successHistogram ?? oha?.raw?.responseTimeHistogramSuccessful;
  const goodputMeasured = !goodput || goodput.status === 'measured';
  if (goodputMeasured && ohaSuccessHist && typeof ohaSuccessHist === 'object') {
    for (const [secStr, countRaw] of Object.entries(ohaSuccessHist)) {
      const sec = Number(secStr);
      const count = Number(countRaw);
      if (Number.isFinite(sec) && sec >= 0 && Number.isInteger(count) && count >= 0) {
        writer.addHistogram({ driver: 'oha', scope: 'success', bucket_ms: Math.round(sec * 1_000_000) / 1000, count });
      }
    }
  }
  const memSamples = xray?.passes?.mem?.timeSeries ?? [];
  for (const s of memSamples) {
    if (typeof s?.rssKb === 'number') {
      writer.addSample({ ts_ms: Math.round((s.elapsedSec ?? 0) * 1000), kind: 'rss_kb', value: s.rssKb, unit: 'kB' });
    }
  }
  if (xray?.passes?.mem?.observerOverhead) {
    writer.addEvent({ kind: 'observer_overhead', payload: xray.passes.mem.observerOverhead });
  }
  return writer.flush().runId;
}

export function queryRuns(db, { rt = null, scenario = null, tier = null, limit = 20 } = {}) {
  const where = [];
  const params = [];
  if (rt) {
    where.push('runtime = ?');
    params.push(rt);
  }
  if (scenario) {
    where.push('scenario = ?');
    params.push(scenario);
  }
  if (tier) {
    where.push('verdict_tier = ?');
    params.push(tier);
  }
  const sql = `SELECT * FROM perf_runs${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  return db.prepare(sql).all(...params, Math.max(1, Number(limit) || 20));
}

export function verifyLedgerIntegrity(db) {
  const rows = db.prepare('PRAGMA integrity_check;').all();
  const messages = rows.map((r) => r.integrity_check);
  return { ok: messages.length === 1 && messages[0] === 'ok', messages };
}

export function checkpointLedger(db) {
  return db.prepare('PRAGMA wal_checkpoint(TRUNCATE);').all();
}

export function pruneLedgerRuns(db, { retainDays = null, maxRuns = null } = {}) {
  let deletedRuns = 0;
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (typeof retainDays === 'number' && Number.isFinite(retainDays) && retainDays >= 0) {
      const cutoff = new Date(Date.now() - retainDays * 86_400_000).toISOString();
      const res = db.prepare('DELETE FROM perf_runs WHERE created_at < ?').run(cutoff);
      deletedRuns += Number(res.changes ?? 0);
    }
    if (typeof maxRuns === 'number' && Number.isFinite(maxRuns) && maxRuns >= 0) {
      const res = db
        .prepare(
          'DELETE FROM perf_runs WHERE id NOT IN (SELECT id FROM perf_runs ORDER BY id DESC LIMIT ?)'
        )
        .run(Math.max(0, Math.floor(maxRuns)));
      deletedRuns += Number(res.changes ?? 0);
    }
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
    }
    throw err;
  }
  return { deletedRuns };
}

export function exportLedgerJsonl(db, { table = 'perf_runs', limit = 1000 } = {}) {
  if (!ALLOWED_EXPORT_TABLES.has(table)) {
    throw new TypeError(`Unsupported ledger export table: ${table}`);
  }
  const rows = db.prepare(`SELECT * FROM ${table} ORDER BY id DESC LIMIT ?`).all(Math.max(1, Number(limit) || 1000));
  return rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : '');
}
