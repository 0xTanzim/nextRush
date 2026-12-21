#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { LISTEN_HOST } from '../catalog/constants.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { parseArgs } from '../src/core/args.js';
import { createSeededRng, pairedBootstrapCI, wilcoxonSignedRank } from '../src/core/paired-stats.js';
import { parseLatencyToMs } from '../src/core/stats.js';
import { REPO_ROOT, ROOT_DIR } from '../src/core/paths.js';
import { parseDuration } from '../src/core/time.js';
import { buildOhaArgs, hasOha, parseOhaJson } from '../src/drivers/oha.js';
import { collectBuildFreshness } from '../src/exec/built-outputs.js';
import { captureHostTelemetrySnapshot, summarizeHostTelemetryDelta } from '../src/exec/host-telemetry.js';
import { wrapWithTaskset } from '../src/exec/pinning.js';
import { acquireRunLease } from '../src/exec/run-lease.js';
import { getFreePort, killProcessGroup, raceReady, spawnDetached } from '../src/exec/process-supervisor.js';
import { expandCpuList, hostLoadAverage } from '../src/exec/system.js';
import { MAX_CLIENT_CPU_BUSY_PCT, MAX_CLIENT_SIBLING_NOISE_PCT, VERDICT_MIN_DURATION_SEC, VERDICT_MIN_PAIRS, VERDICT_MIN_WARMUP_SEC, maxHostLoadForCpus } from '../src/gates/evidence-contract.js';
import { createBufferedRunWriter } from '../src/ledger/ledger.js';
import { selectQuietestDisjointPins, startInterferenceWindow } from '../src/measure/cpu-busy.js';
import { hasPerf, parsePerfStatCsv, evaluateEventMuxValidity } from '../src/measure/perf-stat.js';
import { buildXrayDiff, renderXrayDiffMarkdown } from './xray-diff.mjs';
import { runXray } from './xray.mjs';

const MIN_STEADY_SEC = VERDICT_MIN_DURATION_SEC;
const MIN_WARMUP_SEC = VERDICT_MIN_WARMUP_SEC;
const PAIR_COUNT_MIN = VERDICT_MIN_PAIRS;

function printHelp() {
  console.log(`Usage: node scripts/perf-loop.mjs <init|evaluate|status|rollback> [options]

Objective-driven closed-loop tournament controller (PerfAgent + Sumner oracle-first keep/rollback).

Commands:
  init       Record clean baseline X-Ray + lock oracle executed test counts + snapshot baseline owned_paths
  evaluate   Run locked oracle + randomized interleaved paired A/B + X-Ray diff; keep winner or rollback loser
  status     Print current loop state, best_patch metrics, and iteration ledger
  rollback   Restore owned_paths cleanly from snapshots/best without touching unrelated user changes

Options:
  --task <id>              Loop task directory under .playbook-work/<id> (required)
  --rt <node|bun|deno>     Target runtime (default: node)
  --scenario <id>          Catalog scenario (default: hello-world)
  --entry <devcheck-entry> Optional dev-check source entry (e.g. serve-nextrush)
  --owned <csv>            Comma-separated writable file paths owned by this experiment
  --pkg <filter>           Optional pnpm package filter for vitest oracle (e.g. @nextrush/core)
  --candidate <name>       Candidate id (evaluate)
  --hypothesis <text>      1-sentence hypothesis + falsifier (evaluate)
  --warmup <dur>           Baseline/X-Ray warmup (default: 15s)
  --duration <dur>         X-Ray steady duration (default: 30s; <30s enforces SMOKE_ONLY, refuses ACCEPT)
  --pair-duration <dur>    Per-trial interleaved A/B sample duration (default: 6s -> 6s x 10 trials >= 60s total)
  --pairs <n>              Interleaved A/B pairs (default: 5, min: 5)
  --threshold <pct>        Practical improvement threshold % (default: 2.0)
  --mode <dev|ci>          dev (default: quietest core, warns on sibling/load drift) or ci (strict rejection)
  --diag-duration <dur>    Diagnostic Pass 2-5 duration forwarded to X-Ray (default: 15s)
  --auto-rollback          Restore snapshots/best automatically on REJECT_* verdicts
`);
}

export function evaluateEnvironmentHealth({
  mode = 'dev',
  saturatedTrials = [],
  noisyTrials = [],
  staleCount = 0,
  loadNow = null,
  logicalCpus = null,
} = {}) {
  const isDev = mode === 'dev';
  const loadCap = maxHostLoadForCpus(logicalCpus);
  const loadOverCap = typeof loadNow === 'number' && Number.isFinite(loadNow) && loadNow > loadCap;
  const hardReasons = [];
  const warnings = [];

  if (saturatedTrials.length > 0) {
    hardReasons.push(`client CPU saturated (${saturatedTrials.join(',')}; limit <${MAX_CLIENT_CPU_BUSY_PCT}%)`);
  }
  if (staleCount > 0) {
    hardReasons.push(`stale dist/ build (${staleCount} package(s))`);
  }

  if (noisyTrials.length > 0) {
    const msg = `client HT-sibling interference (${noisyTrials.join(',')}; limit <${MAX_CLIENT_SIBLING_NOISE_PCT}%)`;
    if (isDev) warnings.push(msg);
    else hardReasons.push(msg);
  }
  if (loadOverCap) {
    const msg = `host load ${loadNow} > ${loadCap}`;
    if (isDev) warnings.push(msg);
    else hardReasons.push(msg);
  }

  return {
    envInvalid: hardReasons.length > 0,
    loadCap,
    loadOverCap,
    warnings,
    reason: hardReasons.join('; '),
  };
}

export function stripAnsi(s) {
  return stripVTControlCharacters(String(s ?? ''));
}

export function parseVitestSummary(output) {
  const clean = stripAnsi(output);
  const testsLine = /Tests\s+([^\n]+)/i.exec(clean);
  if (!testsLine) return null;
  const segment = testsLine[1];
  const passed = Number(/(\d+)\s+passed/i.exec(segment)?.[1] ?? 0);
  const failed = Number(/(\d+)\s+failed/i.exec(segment)?.[1] ?? 0);
  const skipped = Number(/(\d+)\s+skipped/i.exec(segment)?.[1] ?? 0);
  return { passed, failed, skipped, executed: passed + failed };
}

export function parseDevCheckProbeCounts(output) {
  const clean = stripAnsi(output);
  const m = /PASS\s+(\d+)\s+WARN\s+(\d+)\s+KNOWN\s+(\d+)\s+FAIL\s+(\d+)/.exec(clean);
  if (!m) return null;
  return {
    pass: Number(m[1]),
    warn: Number(m[2]),
    known: Number(m[3]),
    fail: Number(m[4]),
    executed: Number(m[1]) + Number(m[4]),
  };
}

export function decideVerdict({
  oraclePassed,
  oracleMetaValid,
  durSec,
  warmSec,
  ciLowPct,
  ciHighPct,
  medianDiffPct,
  thresholdPct = 2.0,
  higherIsBetter = true,
  guardrailRegressed = false,
  wilcoxonPValue = null,
  pairCount = null,
  requireFormalWilcoxon = false,
  experimentInvalid = false,
  mode = 'ci',
}) {
  const isDev = mode === 'dev';
  if (experimentInvalid) return 'INVALID_EXPERIMENT';
  if (!oraclePassed || !oracleMetaValid) return 'REJECT_CORRECTNESS';
  if (durSec < MIN_STEADY_SEC || warmSec < MIN_WARMUP_SEC) return 'SMOKE_ONLY';
  if (guardrailRegressed) return 'REJECT_REGRESSION';

  const containsZero = ciLowPct <= 0 && ciHighPct >= 0;
  if (containsZero) return 'NO_DETECTED_EFFECT';

  const improved = higherIsBetter
    ? medianDiffPct >= thresholdPct && ciLowPct > 0
    : medianDiffPct <= -thresholdPct && ciHighPct < 0;
  const regressed = higherIsBetter ? ciHighPct < 0 : ciLowPct > 0;
  if (regressed) return 'REJECT_REGRESSION';
  if (improved) {
    if (
      requireFormalWilcoxon &&
      ((typeof pairCount === 'number' && pairCount < 8) ||
        (typeof wilcoxonPValue === 'number' && wilcoxonPValue >= 0.05))
    ) {
      return 'INCONCLUSIVE';
    }
    return isDev ? 'DIRECTIONAL_WIN' : 'ACCEPT';
  }
  return 'NO_DETECTED_EFFECT';
}

function snapshotFiles(ownedPaths, snapDir) {
  rmSync(snapDir, { recursive: true, force: true });
  mkdirSync(snapDir, { recursive: true });
  const manifest = [];
  for (const rel of ownedPaths) {
    const abs = resolve(REPO_ROOT, rel);
    const dst = join(snapDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    if (existsSync(abs)) {
      copyFileSync(abs, dst);
      manifest.push({ path: rel, existed: true });
    } else {
      manifest.push({ path: rel, existed: false });
    }
  }
  writeFileSync(join(snapDir, '.snapshot-manifest.json'), JSON.stringify(manifest, null, 2));
}

function restoreSnapshot(snapDir) {
  const manifestPath = join(snapDir, '.snapshot-manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing snapshot manifest at ${manifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const item of manifest) {
    const abs = resolve(REPO_ROOT, item.path);
    const src = join(snapDir, item.path);
    if (item.existed && existsSync(src)) {
      mkdirSync(dirname(abs), { recursive: true });
      copyFileSync(src, abs);
    } else if (!item.existed && existsSync(abs)) {
      rmSync(abs, { force: true });
    }
  }
}

function runOracleChecks({ pkgFilter, runtimes }) {
  const results = { passed: true, checks: [], totalExecuted: 0, totalSkipped: 0, failures: [] };

  if (pkgFilter) {
    const r = spawnSync('pnpm', ['--filter', pkgFilter, 'test'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 180_000 });
    const parsed = parseVitestSummary(r.stdout + '\n' + r.stderr);
    const ok = r.status === 0 && parsed !== null && parsed.executed > 0 && parsed.skipped === 0 && parsed.failed === 0;
    results.checks.push({ name: `vitest:${pkgFilter}`, status: r.status, parsed });
    if (parsed) {
      results.totalExecuted += parsed.executed;
      results.totalSkipped += parsed.skipped;
    }
    if (!ok) {
      results.passed = false;
      results.failures.push(`vitest:${pkgFilter} failed or skipped (exit=${r.status}, parsed=${JSON.stringify(parsed)})`);
    }
  }

  for (const rt of runtimes) {
    if (rt !== 'bun' && rt !== 'node') continue;
    const r = spawnSync('node', [join(ROOT_DIR, 'suites/dev-check/check.mjs'), 'probe', '--rt', rt], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 120_000,
    });
    const parsed = parseDevCheckProbeCounts(r.stdout + '\n' + r.stderr);
    const ok = r.status === 0 && parsed !== null && parsed.fail === 0 && parsed.executed > 0;
    results.checks.push({ name: `probe:${rt}`, status: r.status, parsed });
    if (parsed) results.totalExecuted += parsed.executed;
    if (!ok) {
      results.passed = false;
      results.failures.push(`dev-check probe --rt ${rt} failed (exit=${r.status})`);
    }
  }

  return results;
}

function hashOwnedPaths(ownedPaths) {
  const hash = createHash('sha256');
  for (const rel of [...ownedPaths].sort()) {
    const abs = resolve(REPO_ROOT, rel);
    hash.update(rel);
    hash.update('\0');
    if (existsSync(abs)) {
      hash.update(readFileSync(abs));
    } else {
      hash.update('<missing>');
    }
    hash.update('\0');
  }
  return hash.digest('hex');
}

function snapshotsAreIdentical(ownedPaths, snapA, snapB) {
  for (const rel of ownedPaths) {
    const fileA = join(snapA, rel);
    const fileB = join(snapB, rel);
    const existsA = existsSync(fileA);
    const existsB = existsSync(fileB);
    if (existsA !== existsB) return false;
    if (existsA && readFileSync(fileA).compare(readFileSync(fileB)) !== 0) return false;
  }
  return true;
}

const LOOP_PMU_EVENTS = 'task-clock:u,cycles:u,instructions:u,context-switches:u,cpu-migrations:u';

async function measureOneTrial({
  rt,
  scenario,
  entry,
  serverRel,
  pairWarmup = '3s',
  pairDuration,
  connections,
  pins,
  capturePmu = false,
}) {
  const port = await getFreePort(LISTEN_HOST);
  let cmd = rt;
  let args;
  let tmpOut = null;

  if (entry) {
    const buildScript = join(ROOT_DIR, 'suites/dev-check/lib/build.ts');
    const entryPath = join(ROOT_DIR, 'suites/dev-check/entries', `${entry}.ts`);
    const target = rt === 'node' ? 'node' : 'bun';
    tmpOut = join(ROOT_DIR, 'suites/dev-check/.out', `loop-${process.pid}-${Date.now()}.${target}.js`);
    mkdirSync(dirname(tmpOut), { recursive: true });
    const b = spawnSync('bun', [buildScript, entryPath, tmpOut, target], { encoding: 'utf8', timeout: 30_000 });
    if (b.status !== 0) throw new Error(`bundle failed: ${b.stderr || b.stdout}`);
    args = rt === 'deno' ? ['run', '--allow-all', '--quiet', tmpOut] : [tmpOut];
  } else {
    const srvFile = resolve(ROOT_DIR, 'catalog/servers', serverRel || (rt === 'bun' ? 'bun/nextrush-bun.js' : 'node/nextrush-v4.js'));
    args = rt === 'bun' ? ['run', srvFile] : [srvFile];
  }

  const { command: srvCmd, args: srvArgs } = wrapWithTaskset(cmd, args, pins.serverPin, { label: 'Server' });
  const child = spawnDetached(srvCmd, srvArgs, {
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (d) => { stderr = (stderr + d.toString()).slice(-16_384); });

  try {
    const url = `http://${LISTEN_HOST}:${port}${scenario.path}`;
    await raceReady({ child, url: `http://${LISTEN_HOST}:${port}/`, timeoutMs: 10_000, pollIntervalMs: 80, getStderr: () => stderr });

    const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
    const threads = Math.max(1, clientCpus.length || 2);
    if (!hasOha()) throw new Error('Interleaved wire requires oha to be installed');

    const runDriver = async (dur) => {
      const oArgs = buildOhaArgs({ url, method: scenario.method, headers: scenario.headers ?? {}, body: scenario.body, connections, threads, duration: dur });
      const { command, args: cArgs } = wrapWithTaskset('oha', oArgs, pins.clientPin, { label: 'Client' });
      const r = spawnSync(command, cArgs, { encoding: 'utf8', timeout: (parseDuration(dur) + 20) * 1000 });
      if (r.status !== 0) throw new Error(`oha failed: ${r.stderr}`);
      return parseOhaJson(r.stdout);
    };

    const warmupStartedAt = new Date().toISOString();
    const warmupStartMs = Date.now();
    await runDriver(pairWarmup);
    const warmupEndedAt = new Date().toISOString();
    const actualWarmupSec = Math.round(((Date.now() - warmupStartMs) / 1000) * 100) / 100;

    const telemetryStart = captureHostTelemetrySnapshot();
    const measureStartedAt = new Date().toISOString();
    const trialStartMs = Date.now();
    const serverCpus = pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []);
    const win = clientCpus.length > 0
      ? startInterferenceWindow({
          clientCpus,
          clientSiblingCpus: pins.clientSiblingCpus ?? [],
          serverCpus,
          serverSiblingCpus: pins.serverSiblingCpus ?? [],
          osCpus: pins.osCpus ?? [],
        })
      : null;

    let perfChild = null;
    let perfStderr = '';
    if (capturePmu) {
      if (!hasPerf()) throw new Error('--metric cyc/insn requires Linux perf');
      perfChild = spawnDetached('perf', ['stat', '-p', String(child.pid), '-x', ',', '-e', LOOP_PMU_EVENTS], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      perfChild.stderr?.on('data', (d) => { perfStderr += d.toString(); });
    }

    const res = await runDriver(pairDuration);
    const measureEndedAt = new Date().toISOString();
    const actualMeasureSec = Math.round(((Date.now() - trialStartMs) / 1000) * 100) / 100;
    const intf = win?.stop() ?? null;
    const telemetryEnd = captureHostTelemetrySnapshot();
    const telemetryDelta = summarizeHostTelemetryDelta(telemetryStart, telemetryEnd, Date.now() - trialStartMs);

    let pmuParsed = null;
    if (perfChild) {
      await new Promise((resolveStop) => {
        const t = setTimeout(() => { try { perfChild.kill('SIGKILL'); } catch {} resolveStop(); }, 1500);
        perfChild.once('exit', () => { clearTimeout(t); resolveStop(); });
        try { perfChild.kill('SIGINT'); } catch { clearTimeout(t); resolveStop(); }
      });
      pmuParsed = parsePerfStatCsv(perfStderr, res.requests || 0);
      pmuParsed.muxValidity = evaluateEventMuxValidity(pmuParsed, 'CORE');
      if (!pmuParsed.muxValidity.valid) {
        pmuParsed.cyclesPerReq = null;
        pmuParsed.userCyclesPerReq = null;
        pmuParsed.instructionsPerReq = null;
      }
    }

    return {
      rps: res.rps,
      p99Ms: parseLatencyToMs(res.latency?.p99),
      p999Ms: parseLatencyToMs(res.latency?.p999),
      warmupStartedAt,
      warmupEndedAt,
      actualWarmupSec,
      measureStartedAt,
      measureEndedAt,
      actualMeasureSec,
      cyclesPerReq: pmuParsed?.userCyclesPerReq ?? pmuParsed?.cyclesPerReq ?? null,
      instructionsPerReq: pmuParsed?.instructionsPerReq ?? null,
      pmuMuxValidity: pmuParsed?.muxValidity ?? null,
      userEffectiveGhz: pmuParsed?.userEffectiveGhz?.value ?? null,
      cpuMigrations: pmuParsed?.cpuMigrations ?? null,
      contextSwitches: pmuParsed?.contextSwitches ?? null,
      pkgTempC: telemetryEnd.packageTempC?.value ?? null,
      psiCpuSomePct: telemetryDelta.psiCpu?.somePct ?? null,
      clientCpu: intf?.clientCpuPct ?? null,
      clientMaxSingleCpuPct: intf?.clientMaxSingleCpuPct ?? null,
      clientSiblingNoisePct: intf?.clientSiblingNoisePct ?? null,
      serverCpuPct: intf?.serverCpuPct ?? null,
      serverSiblingNoisePct: intf?.serverSiblingNoisePct ?? null,
      saturated: Boolean(intf?.saturated),
      noisy: Boolean(intf?.noisy),
    };
  } finally {
    await killProcessGroup(child, 700);
    if (tmpOut && existsSync(tmpOut)) rmSync(tmpOut, { force: true });
  }
}

function appendDeadEndTsv({ commit, engine, hypothesis, result, reason, artifactRef }) {
  const tsvPath = join(ROOT_DIR, 'truth/DEAD-ENDS.tsv');
  if (!existsSync(tsvPath)) return;
  const clean = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  const row = [
    new Date().toISOString().slice(0, 10),
    clean(commit),
    clean(engine),
    clean(hypothesis),
    clean(result),
    clean(reason),
    clean(artifactRef),
  ].join('\t');
  appendFileSync(tsvPath, row + '\n', 'utf8');
}

function readLoopDir(task) {
  if (!task || typeof task !== 'string') throw new Error('--task <id> is required');
  return join(REPO_ROOT, '.playbook-work', task);
}

async function cmdInit(args) {
  const loopDir = readLoopDir(args.task);
  const owned = typeof args.owned === 'string' ? args.owned.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (owned.length === 0) throw new Error('--owned <comma-separated-paths> is required so rollback stays scoped');
  const rt = typeof args.rt === 'string' ? args.rt : 'node';
  const scenario = typeof args.scenario === 'string' ? args.scenario : 'hello-world';
  const pkgFilter = typeof args.pkg === 'string' ? args.pkg : null;
  const warmup = typeof args.warmup === 'string' ? args.warmup : '15s';
  const duration = typeof args.duration === 'string' ? args.duration : '30s';
  const diagDuration = typeof args['diag-duration'] === 'string' ? args['diag-duration'] : '15s';
  const mode = args.mode === 'ci' || args.mode === 'dev' ? args.mode : 'dev';
  if (parseDuration(duration) < MIN_STEADY_SEC) {
    console.warn(`WARNING: steady duration "${duration}" < ${MIN_STEADY_SEC}s on a developer host — use >=30s for reliable verdicts.`);
  }
  if (parseDuration(warmup) < MIN_WARMUP_SEC) {
    console.warn(`WARNING: warmup "${warmup}" < ${MIN_WARMUP_SEC}s — use >=15s so JIT tiers stabilize.`);
  }

  mkdirSync(join(loopDir, 'iterations'), { recursive: true });
  snapshotFiles(owned, join(loopDir, 'snapshots/best'));

  const oracle = runOracleChecks({ pkgFilter, runtimes: ['bun', 'node'] });
  if (!oracle.passed) {
    throw new Error(`Baseline oracle failed before starting loop:\n${oracle.failures.join('\n')}`);
  }

  const baseDir = join(loopDir, 'baseline-xray');
  const xrayRes = await runXray({
    leaseHeld: true,
    rt,
    scenario,
    entry: typeof args.entry === 'string' ? args.entry : null,
    server: typeof args.server === 'string' ? args.server : null,
    warmup,
    duration,
    'diag-duration': diagDuration,
    mode,
    out: baseDir,
  });

  const commit = execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const state = {
    schema: 'nextrush-perf-loop/v1',
    task: args.task,
    commit,
    runtime: rt,
    scenario,
    entry: typeof args.entry === 'string' ? args.entry : null,
    server: typeof args.server === 'string' ? args.server : null,
    pkgFilter,
    ownedPaths: owned,
    baselineExecutedTests: oracle.totalExecuted,
    baselineXrayPath: xrayRes.outJsonPath,
    bestXrayPath: xrayRes.outJsonPath,
    iterations: [],
    createdAt: new Date().toISOString(),
  };
  writeFileSync(join(loopDir, 'loop-state.json'), JSON.stringify(state, null, 2) + '\n', 'utf8');
  console.log(`Initialized loop ${args.task}: oracle=${oracle.totalExecuted} executed, baseline X-Ray -> ${xrayRes.outDir}/xray.md`);
}

async function cmdEvaluate(args) {
  const loopDir = readLoopDir(args.task);
  const statePath = join(loopDir, 'loop-state.json');
  if (!existsSync(statePath)) throw new Error(`Loop not initialized: missing ${statePath}`);
  const state = JSON.parse(readFileSync(statePath, 'utf8'));

  const candidateName = typeof args.candidate === 'string' ? args.candidate : `iter-${state.iterations.length + 1}`;
  const hypothesis = typeof args.hypothesis === 'string' ? args.hypothesis : 'Unspecified structural hypothesis';
  const warmup = typeof args.warmup === 'string' ? args.warmup : '15s';
  const duration = typeof args.duration === 'string' ? args.duration : '30s';
  const diagDuration = typeof args['diag-duration'] === 'string' ? args['diag-duration'] : '15s';
  const mode = args.mode === 'ci' || args.mode === 'dev' ? args.mode : 'dev';
  if (parseDuration(duration) < MIN_STEADY_SEC) {
    console.warn(`WARNING: steady duration "${duration}" < ${MIN_STEADY_SEC}s on a developer host — evaluate will return SMOKE_ONLY.`);
  }
  const pairWarmup = typeof args['pair-warmup'] === 'string' ? args['pair-warmup'] : (mode === 'ci' ? '15s' : '3s');
  const pairDuration = typeof args['pair-duration'] === 'string' ? args['pair-duration'] : (mode === 'ci' ? '30s' : '6s');
  const pairs = Math.max(PAIR_COUNT_MIN, Number(args.pairs ?? PAIR_COUNT_MIN));
  const thresholdPct = Number(args.threshold ?? 2.0);
  const autoRollback = args['auto-rollback'] === true;
  const metric = typeof args.metric === 'string' ? args.metric : 'rps';
  const higherIsBetter = metric === 'rps';
  const seed = Number.isFinite(Number(args.seed)) ? Number(args.seed) : 42;
  const rebuildCmd = typeof args['rebuild-cmd'] === 'string' ? args['rebuild-cmd'] : null;

  const iterDir = join(loopDir, 'iterations', `${String(state.iterations.length + 1).padStart(2, '0')}-${candidateName}`);
  mkdirSync(iterDir, { recursive: true });
  snapshotFiles(state.ownedPaths, join(iterDir, 'candidate-snap'));
  const isNullAA = snapshotsAreIdentical(state.ownedPaths, join(loopDir, 'snapshots/best'), join(iterDir, 'candidate-snap'));

  if (!state.entry && !rebuildCmd && !isNullAA) {
    throw new Error('Server mode requires --rebuild-cmd so before/after snapshots rebuild dist/. Prefer --entry source mode.');
  }
  if (!hasOha()) {
    throw new Error('perf-loop evaluate requires oha to be installed');
  }

  const capturePmu = metric === 'cyc' || metric === 'insn';
  const oracle = runOracleChecks({ pkgFilter: state.pkgFilter, runtimes: ['bun', 'node'] });
  const oracleMetaValid = oracle.totalExecuted >= state.baselineExecutedTests && oracle.totalSkipped === 0;

  let verdict = 'REJECT_CORRECTNESS';
  let statsJson = null;
  let xrayDiff = null;

  if (!oracle.passed || !oracleMetaValid) {
    if (autoRollback) restoreSnapshot(join(loopDir, 'snapshots/best'));
  } else {
    const pins = await selectQuietestDisjointPins({ sampleMs: 500 });
    const scenarioObj = SCENARIOS.find((s) => s.id === state.scenario);
    const rng = createSeededRng(seed);
    const beforeVals = [];
    const afterVals = [];
    const trialRecords = [];
    const saturatedTrials = [];
    const noisyTrials = [];
    const tsvLines = ['workload\tside\ttrial\tvalue\tclientCpu\tsiblingNoise\tserverCpu\teffGhz\tmigrations\ttempC'];
    const extractValue = (trial) => {
      if (metric === 'p99') return trial.p99Ms;
      if (metric === 'p999') return trial.p999Ms;
      if (metric === 'cyc') return trial.cyclesPerReq;
      if (metric === 'insn') return trial.instructionsPerReq;
      return trial.rps;
    };

    for (let i = 1; i <= pairs; i++) {
      const candidateFirst = rng() < 0.5;
      const order = candidateFirst ? ['after', 'before'] : ['before', 'after'];
      let bVal = null;
      let aVal = null;
      for (const side of order) {
        if (!isNullAA) {
          restoreSnapshot(side === 'before' ? join(loopDir, 'snapshots/best') : join(iterDir, 'candidate-snap'));
          if (rebuildCmd) {
            const rb = spawnSync('bash', ['-c', rebuildCmd], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 120_000 });
            if (rb.status !== 0) throw new Error(`--rebuild-cmd failed for ${side}: ${rb.stderr || rb.stdout}`);
          }
        }
        const sideSourceHash = hashOwnedPaths(state.ownedPaths);
        const trial = await measureOneTrial({
          rt: state.runtime,
          scenario: scenarioObj,
          entry: state.entry,
          serverRel: state.server,
          pairWarmup,
          pairDuration,
          connections: 64,
          pins,
          capturePmu,
        });
        if (trial.saturated) {
          saturatedTrials.push(`${side}#${i}(client=${trial.clientCpu}%)`);
        }
        if (trial.noisy) {
          noisyTrials.push(`${side}#${i}(sib=${trial.clientSiblingNoisePct}%)`);
        }
        const v = extractValue(trial);
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          throw new Error(`Metric "${metric}" missing in ${side} trial #${i}`);
        }
        if (side === 'before') bVal = v;
        else aVal = v;
        trialRecords.push({
          pair_index: i,
          side,
          metric,
          value: v,
          unit: metric === 'rps' ? 'req/s' : metric === 'cyc' ? 'cycles/req' : metric === 'insn' ? 'insn/req' : 'ms',
          metadata: {
            sourceHash: sideSourceHash,
            pmuMuxValidity: trial.pmuMuxValidity,
            warmupStartedAt: trial.warmupStartedAt,
            warmupEndedAt: trial.warmupEndedAt,
            actualWarmupSec: trial.actualWarmupSec,
            measureStartedAt: trial.measureStartedAt,
            measureEndedAt: trial.measureEndedAt,
            actualMeasureSec: trial.actualMeasureSec,
            userEffectiveGhz: trial.userEffectiveGhz,
            cpuMigrations: trial.cpuMigrations,
            contextSwitches: trial.contextSwitches,
            pkgTempC: trial.pkgTempC,
            psiCpuSomePct: trial.psiCpuSomePct,
            clientCpu: trial.clientCpu,
            clientMaxSingleCpuPct: trial.clientMaxSingleCpuPct,
          },
        });
        tsvLines.push(
          `${state.scenario}\t${side}\t${i}\t${v.toFixed(4)}\t${trial.clientCpu ?? ''}\t${trial.clientSiblingNoisePct ?? ''}\t${trial.serverCpuPct ?? ''}\t${trial.userEffectiveGhz ?? ''}\t${trial.cpuMigrations ?? ''}\t${trial.pkgTempC ?? ''}`
        );
      }
      beforeVals.push(bVal);
      afterVals.push(aVal);
    }

    if (!isNullAA) {
      restoreSnapshot(join(iterDir, 'candidate-snap'));
      if (rebuildCmd) {
        const rb = spawnSync('bash', ['-c', rebuildCmd], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 120_000 });
        if (rb.status !== 0) throw new Error(`--rebuild-cmd failed restoring candidate: ${rb.stderr || rb.stdout}`);
      }
    }
    const tsvPath = join(iterDir, 'paired-samples.tsv');
    writeFileSync(tsvPath, tsvLines.join('\n') + '\n', 'utf8');

    const ci = pairedBootstrapCI(beforeVals, afterVals, {
      iterations: 4000,
      seed,
      direction: higherIsBetter ? 'higher' : 'lower',
    });
    const wilcoxon = wilcoxonSignedRank(beforeVals, afterVals);
    const medianDiffPct = ci.medianDeltaPct;
    const ciLowPct = ci.ciLowPct;
    const ciHighPct = ci.ciHighPct;

    let candXray = null;
    if (!isNullAA) {
      const candXrayDir = join(iterDir, 'xray');
      candXray = await runXray({
        leaseHeld: true,
        rt: state.runtime,
        scenario: state.scenario,
        entry: state.entry,
        server: state.server,
        passes: '1,2,3,4',
        warmup,
        duration,
        'diag-duration': diagDuration,
        mode,
        out: candXrayDir,
        compare: state.bestXrayPath,
      });
      const bestXray = JSON.parse(readFileSync(state.bestXrayPath, 'utf8'));
      xrayDiff = buildXrayDiff(bestXray, candXray.data);
      writeFileSync(join(iterDir, 'xray-diff.json'), JSON.stringify(xrayDiff, null, 2) + '\n');
      writeFileSync(join(iterDir, 'xray-diff.md'), renderXrayDiffMarkdown(xrayDiff));
    }

    const freshness = state.entry ? { staleCount: 0 } : collectBuildFreshness(REPO_ROOT);
    const loadNow = hostLoadAverage();
    const env = evaluateEnvironmentHealth({
      mode,
      saturatedTrials,
      noisyTrials,
      staleCount: freshness.staleCount,
      loadNow,
      logicalCpus: pins.logicalCpus ?? null,
    });
    statsJson = { metric, mode, seed, isNullAA, loadNow, loadCap: env.loadCap, saturatedTrials, noisyTrials, warnings: env.warnings, wilcoxon, ...ci };

    const actualWarmupSecs = trialRecords.map((t) => t.metadata.actualWarmupSec).filter((v) => typeof v === 'number');
    const actualMeasureSecs = trialRecords.map((t) => t.metadata.actualMeasureSec).filter((v) => typeof v === 'number');
    const minActualWarmupSec = actualWarmupSecs.length > 0 ? Math.min(...actualWarmupSecs) : 0;
    const minActualMeasureSec = actualMeasureSecs.length > 0 ? Math.min(...actualMeasureSecs) : 0;

    if (env.envInvalid) {
      verdict = 'INVALID_EXPERIMENT';
    } else {
      verdict = decideVerdict({
        oraclePassed: oracle.passed,
        oracleMetaValid,
        durSec: minActualMeasureSec,
        warmSec: minActualWarmupSec,
        ciLowPct,
        ciHighPct,
        medianDiffPct,
        thresholdPct,
        higherIsBetter,
        guardrailRegressed: xrayDiff?.crossMetricAgreement === 'AGREED_REGRESSION',
        wilcoxonPValue: wilcoxon.exactPValue,
        pairCount: pairs,
        requireFormalWilcoxon: mode === 'ci',
        mode,
      });
    }

    try {
      const writer = createBufferedRunWriter();
      writer.setRun({
        created_at: new Date().toISOString(),
        source: 'perf-loop',
        commit_sha: state.commit,
        runtime: state.runtime,
        target: state.server || state.entry,
        scenario: state.scenario,
        verdict_tier: verdict,
        artifact_path: tsvPath,
      });
      for (const tr of trialRecords) writer.addTrial(tr);
      writer.addEvent({ kind: 'perf_loop_verdict', payload: { candidate: candidateName, verdict, wilcoxon, ci } });
      writer.flush();
    } catch {}

    if (verdict === 'ACCEPT' && mode === 'ci' && candXray) {
      snapshotFiles(state.ownedPaths, join(loopDir, 'snapshots/best'));
      state.bestXrayPath = candXray.outJsonPath;
    } else if (!isNullAA && verdict !== 'DIRECTIONAL_WIN') {
      if (autoRollback) restoreSnapshot(join(loopDir, 'snapshots/best'));
      appendDeadEndTsv({
        commit: state.commit,
        engine: state.runtime,
        hypothesis: `${candidateName}: ${hypothesis}`,
        result: `${verdict} (${metric} median=${medianDiffPct.toFixed(2)}%, CI=[${ciLowPct.toFixed(2)}%, ${ciHighPct.toFixed(2)}%])`,
        reason: verdict === 'INVALID_EXPERIMENT' ? `mode=${mode}; ${env.reason}` : verdict,
        artifactRef: iterDir,
      });
    }
  }

  const record = {
    iteration: state.iterations.length + 1,
    candidate: candidateName,
    hypothesis,
    verdict,
    oracleExecuted: oracle.totalExecuted,
    oracleSkipped: oracle.totalSkipped,
    oracleFailures: oracle.failures,
    stats: statsJson,
    crossMetricAgreement: xrayDiff?.crossMetricAgreement ?? null,
    remainingTopHotspots: xrayDiff?.remainingTopHotspots?.slice(0, 5) ?? [],
    timestamp: new Date().toISOString(),
  };
  state.iterations.push(record);
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(record, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const cmd = argv.find((a) => ['init', 'evaluate', 'status', 'rollback'].includes(a));
  if (args.help || !cmd) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  if (cmd === 'init') {
    const lease = acquireRunLease({ runId: `perf-loop-init-${process.pid}-${Date.now()}`, outputDir: readLoopDir(args.task) });
    try {
      await cmdInit(args);
    } finally {
      lease.release();
    }
  } else if (cmd === 'evaluate') {
    const lease = acquireRunLease({ runId: `perf-loop-eval-${process.pid}-${Date.now()}`, outputDir: readLoopDir(args.task) });
    try {
      await cmdEvaluate(args);
    } finally {
      lease.release();
    }
  } else if (cmd === 'rollback') {
    const loopDir = readLoopDir(args.task);
    restoreSnapshot(join(loopDir, 'snapshots/best'));
    console.log(`Restored owned_paths cleanly from ${join(loopDir, 'snapshots/best')}`);
  } else if (cmd === 'status') {
    const loopDir = readLoopDir(args.task);
    console.log(readFileSync(join(loopDir, 'loop-state.json'), 'utf8'));
  } else {
    throw new Error(`Unknown command "${cmd}"`);
  }
}
