import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { RESULTS_DIR } from '../core/paths.js';
import { parseLatencyToMs } from '../core/stats.js';

export const DEFAULT_LEDGER_PATH = join(RESULTS_DIR, 'ledger.sqlite');

const SCHEMA_SQL = `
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
`;

export function openLedger(dbPath = DEFAULT_LEDGER_PATH) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA_SQL);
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
    runtime: xray?.runtime ?? 'unknown',
    runtime_version: xray?.runtimeVersion ?? null,
    target: xray?.target ?? null,
    scenario: xray?.scenario ?? 'unknown',
    verdict_tier: xray?.verdictClass ?? null,
    governor: Array.isArray(xray?.governor) ? xray.governor.join(',') : null,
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
  'created_at', 'source', 'commit_sha', 'git_dirty', 'dist_fingerprint', 'runtime', 'runtime_version',
  'target', 'scenario', 'verdict_tier', 'governor', 'no_turbo', 'host_load', 'server_pin', 'client_pin',
  'rps', 'p50_ms', 'p95_ms', 'p99_ms', 'p999_ms', 'server_cpu_us', 'insn_per_req', 'cyc_per_req', 'ipc',
  'l1i_per_req', 'l1d_per_req', 'llc_per_req', 'dtlb_per_req', 'branch_miss_pct', 'min_mux_pct',
  'tma_retiring_pct', 'tma_bad_spec_pct', 'tma_frontend_pct', 'tma_backend_pct',
  'gc_minor_count', 'gc_pause_ms', 'gc_max_pause_ms', 'elu_p99_ms', 'private_dirty_kb',
  'cold_start_ms', 'client_cpu_pct', 'client_sibling_noise_pct', 'artifact_path',
];

export function insertRun(db, row) {
  const placeholders = COLUMNS.map(() => '?').join(', ');
  const stmt = db.prepare(`INSERT INTO perf_runs (${COLUMNS.join(', ')}) VALUES (${placeholders})`);
  const res = stmt.run(...COLUMNS.map((c) => row[c] ?? null));
  return Number(res.lastInsertRowid);
}

export function recordXrayRun(xray, { dbPath = DEFAULT_LEDGER_PATH, artifactPath = null } = {}) {
  const db = openLedger(dbPath);
  try {
    return insertRun(db, rowFromXray(xray, artifactPath));
  } finally {
    db.close();
  }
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
