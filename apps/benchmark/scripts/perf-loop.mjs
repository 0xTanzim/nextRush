#!/usr/bin/env node
import { execSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { LISTEN_HOST } from '../catalog/constants.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { parseArgs } from '../src/core/args.js';
import { hasBinary } from '../src/core/binary.js';
import { REPO_ROOT, ROOT_DIR } from '../src/core/paths.js';
import { parseDuration } from '../src/core/time.js';
import { buildOhaArgs, hasOha, parseOhaJson } from '../src/drivers/oha.js';
import { wrapWithTaskset } from '../src/exec/pinning.js';
import { getFreePort, killProcessGroup, raceReady, spawnDetached } from '../src/exec/process-supervisor.js';
import { allocateDisjointPins, expandCpuList } from '../src/exec/system.js';
import { startCpuWindow } from '../src/measure/cpu-busy.js';
import { buildXrayDiff, renderXrayDiffMarkdown } from './xray-diff.mjs';
import { runXray } from './xray.mjs';

const MIN_STEADY_SEC = 30;
const MIN_WARMUP_SEC = 15;
const PAIR_COUNT_MIN = 5;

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
  --auto-rollback          Restore snapshots/best automatically on REJECT_* verdicts
`);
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
}) {
  if (!oraclePassed || !oracleMetaValid) return 'REJECT_CORRECTNESS';
  if (durSec < MIN_STEADY_SEC || warmSec < MIN_WARMUP_SEC) return 'SMOKE_ONLY';
  if (guardrailRegressed) return 'REJECT_REGRESSION';

  const containsZero = ciLowPct <= 0 && ciHighPct >= 0;
  if (containsZero) return 'REJECT_NOISE';

  const improved = higherIsBetter ? medianDiffPct >= thresholdPct && ciLowPct > 0 : medianDiffPct <= -thresholdPct && ciHighPct < 0;
  const regressed = higherIsBetter ? ciHighPct < 0 : ciLowPct > 0;
  if (regressed) return 'REJECT_REGRESSION';
  if (improved) return 'ACCEPT';
  return 'REJECT_BELOW_THRESHOLD';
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

async function measureOneTrial({ rt, scenario, entry, serverRel, pairDuration, connections, pins }) {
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
    const driver = hasOha() ? 'oha' : hasBinary('wrk') ? 'wrk' : null;
    if (!driver) throw new Error('Neither oha nor wrk installed');

    const runDriver = async (dur) => {
      if (driver === 'oha') {
        const oArgs = buildOhaArgs({ url, method: scenario.method, headers: scenario.headers ?? {}, body: scenario.body, connections, threads, duration: dur });
        const { command, args: cArgs } = wrapWithTaskset('oha', oArgs, pins.clientPin, { label: 'Client' });
        const r = spawnSync(command, cArgs, { encoding: 'utf8', timeout: (parseDuration(dur) + 20) * 1000 });
        if (r.status !== 0) throw new Error(`oha failed: ${r.stderr}`);
        return parseOhaJson(r.stdout).rps;
      }
      throw new Error('Interleaved wire requires oha');
    };

    await runDriver('2s');
    const win = clientCpus.length > 0 ? startCpuWindow(clientCpus) : null;
    const rps = await runDriver(pairDuration);
    const clientCpu = win?.stop()?.busyPct ?? null;
    return { rps, clientCpu };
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
  writeFileSync(tsvPath, readFileSync(tsvPath, 'utf8') + row + '\n', 'utf8');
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

  mkdirSync(join(loopDir, 'iterations'), { recursive: true });
  snapshotFiles(owned, join(loopDir, 'snapshots/best'));

  const oracle = runOracleChecks({ pkgFilter, runtimes: ['bun', 'node'] });
  if (!oracle.passed) {
    throw new Error(`Baseline oracle failed before starting loop:\n${oracle.failures.join('\n')}`);
  }

  const baseDir = join(loopDir, 'baseline-xray');
  const xrayRes = await runXray({
    rt,
    scenario,
    entry: typeof args.entry === 'string' ? args.entry : null,
    server: typeof args.server === 'string' ? args.server : null,
    warmup,
    duration,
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
  const pairDuration = typeof args['pair-duration'] === 'string' ? args['pair-duration'] : '6s';
  const pairs = Math.max(PAIR_COUNT_MIN, Number(args.pairs ?? PAIR_COUNT_MIN));
  const thresholdPct = Number(args.threshold ?? 2.0);
  const autoRollback = args['auto-rollback'] === true;

  const iterDir = join(loopDir, 'iterations', `${String(state.iterations.length + 1).padStart(2, '0')}-${candidateName}`);
  mkdirSync(iterDir, { recursive: true });
  snapshotFiles(state.ownedPaths, join(iterDir, 'candidate-snap'));

  const oracle = runOracleChecks({ pkgFilter: state.pkgFilter, runtimes: ['bun', 'node'] });
  const oracleMetaValid = oracle.totalExecuted >= state.baselineExecutedTests && oracle.totalSkipped === 0;

  let verdict = 'REJECT_CORRECTNESS';
  let statsJson = null;
  let xrayDiff = null;

  if (!oracle.passed || !oracleMetaValid) {
    if (autoRollback) restoreSnapshot(join(loopDir, 'snapshots/best'));
  } else {
    const pins = allocateDisjointPins();
    const scenarioObj = SCENARIOS.find((s) => s.id === state.scenario);
    const tsvLines = ['workload\tside\ttrial\tvalue'];

    for (let i = 1; i <= pairs; i++) {
      const candidateFirst = Math.random() < 0.5;
      const order = candidateFirst ? ['after', 'before'] : ['before', 'after'];
      for (const side of order) {
        restoreSnapshot(side === 'before' ? join(loopDir, 'snapshots/best') : join(iterDir, 'candidate-snap'));
        const trial = await measureOneTrial({
          rt: state.runtime,
          scenario: scenarioObj,
          entry: state.entry,
          serverRel: state.server,
          pairDuration,
          connections: 64,
          pins,
        });
        tsvLines.push(`${state.scenario}\t${side}\t${i}\t${trial.rps.toFixed(2)}`);
      }
    }

    restoreSnapshot(join(iterDir, 'candidate-snap'));
    const tsvPath = join(iterDir, 'paired-samples.tsv');
    writeFileSync(tsvPath, tsvLines.join('\n') + '\n', 'utf8');

    const py = spawnSync(
      'python3',
      [
        join(REPO_ROOT, '.playbook/bin/analyze_paired_samples.py'),
        tsvPath,
        '--metric',
        'rps',
        '--direction',
        'higher',
        '--min-effect',
        '0',
      ],
      { encoding: 'utf8', timeout: 30_000 }
    );
    if (py.status !== 0 && py.status !== 1) {
      throw new Error(`analyze_paired_samples.py failed: ${py.stderr}`);
    }
    statsJson = JSON.parse(py.stdout);
    const wl = statsJson.results?.[0] || {};
    const beforeMed = wl.baseline_median || 1;
    const medianDiff = wl.median_delta_candidate_minus_baseline ?? 0;
    const medianDiffPct = (medianDiff / beforeMed) * 100;
    const ciLowPct = ((wl.ci_low ?? 0) / beforeMed) * 100;
    const ciHighPct = ((wl.ci_high ?? 0) / beforeMed) * 100;

    const candXrayDir = join(iterDir, 'xray');
    const candXray = await runXray({
      rt: state.runtime,
      scenario: state.scenario,
      entry: state.entry,
      server: state.server,
      passes: '1,2,3,4',
      warmup,
      duration,
      out: candXrayDir,
      compare: state.bestXrayPath,
    });
    const bestXray = JSON.parse(readFileSync(state.bestXrayPath, 'utf8'));
    xrayDiff = buildXrayDiff(bestXray, candXray.data);
    writeFileSync(join(iterDir, 'xray-diff.json'), JSON.stringify(xrayDiff, null, 2) + '\n');
    writeFileSync(join(iterDir, 'xray-diff.md'), renderXrayDiffMarkdown(xrayDiff));

    verdict = decideVerdict({
      oraclePassed: oracle.passed,
      oracleMetaValid,
      durSec: parseDuration(duration),
      warmSec: parseDuration(warmup),
      ciLowPct,
      ciHighPct,
      medianDiffPct,
      thresholdPct,
      higherIsBetter: true,
    });

    if (verdict === 'ACCEPT') {
      snapshotFiles(state.ownedPaths, join(loopDir, 'snapshots/best'));
      state.bestXrayPath = candXray.outJsonPath;
    } else {
      if (autoRollback) restoreSnapshot(join(loopDir, 'snapshots/best'));
      appendDeadEndTsv({
        commit: state.commit,
        engine: state.runtime,
        hypothesis: `${candidateName}: ${hypothesis}`,
        result: `${verdict} (median=${medianDiffPct.toFixed(2)}%, CI=[${ciLowPct.toFixed(2)}%, ${ciHighPct.toFixed(2)}%])`,
        reason: verdict,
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
    stats: statsJson?.results?.[0] ?? null,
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
    await cmdInit(args);
  } else if (cmd === 'evaluate') {
    await cmdEvaluate(args);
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
