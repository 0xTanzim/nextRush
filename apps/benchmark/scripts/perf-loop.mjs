#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { SCENARIOS } from '../catalog/scenarios.js';
import { parseArgs } from '../src/core/args.js';
import { createSeededRng, pairedBootstrapCI, wilcoxonSignedRank } from '../src/core/paired-stats.js';
import { REPO_ROOT, ROOT_DIR } from '../src/core/paths.js';
import { parseDuration } from '../src/core/time.js';
import { hasOha } from '../src/drivers/oha.js';
import { collectBuildFreshness } from '../src/exec/built-outputs.js';
import { acquireRunLease } from '../src/exec/run-lease.js';
import { hostLoadAverage } from '../src/exec/system.js';
import { VERDICT_MIN_DURATION_SEC, VERDICT_MIN_PAIRS, VERDICT_MIN_WARMUP_SEC } from '../src/gates/evidence-contract.js';
import { createBufferedRunWriter } from '../src/ledger/ledger.js';
import { selectQuietestDisjointPins } from '../src/measure/cpu-busy.js';
import { readGitInfo } from '../src/measure/provenance.js';
import { parseDevCheckProbeCounts, parseVitestSummary, runOracleChecks, stripAnsi } from './perf-loop/oracle.mjs';
import { hashOwnedPaths, restoreSnapshot, snapshotFiles, snapshotsAreIdentical } from './perf-loop/snapshot.mjs';
import { measureOneTrial } from './perf-loop/trial.mjs';
import { decideVerdict, evaluateEnvironmentHealth } from './perf-loop/verdict.mjs';
import { buildXrayDiff, renderXrayDiffMarkdown } from './xray-diff.mjs';
import { runXray } from './xray.mjs';

export { decideVerdict, evaluateEnvironmentHealth, parseDevCheckProbeCounts, parseVitestSummary, stripAnsi };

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

const readLoopCommit = () => readGitInfo({ cwd: REPO_ROOT, short: true }).commit;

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

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export const METRIC_REGISTRY = Object.freeze({
  rps: Object.freeze({ unit: 'req/s', higherIsBetter: true, extract: (t) => t.rps }),
  p99: Object.freeze({ unit: 'ms', higherIsBetter: false, extract: (t) => t.p99Ms }),
  p999: Object.freeze({ unit: 'ms', higherIsBetter: false, extract: (t) => t.p999Ms }),
  cyc: Object.freeze({ unit: 'cycles/req', higherIsBetter: false, extract: (t) => t.cyclesPerReq }),
  insn: Object.freeze({ unit: 'insn/req', higherIsBetter: false, extract: (t) => t.instructionsPerReq }),
});

function assertSafeId(value, label) {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value) || value.includes('..')) {
    throw new Error(`Invalid ${label} "${String(value)}": expected /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/ without ".."`);
  }
  return value;
}

function resolveLoopMode(raw) {
  if (raw === undefined || raw === null || raw === '') return 'dev';
  if (raw === 'ci' || raw === 'dev') return raw;
  throw new Error(`Invalid --mode "${String(raw)}". Valid: dev, ci`);
}

function parsePairsArg(raw, mode) {
  const minPairs = mode === 'ci' ? 8 : PAIR_COUNT_MIN;
  if (raw === undefined || raw === null || raw === '') return minPairs;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < minPairs) {
    throw new Error(`Invalid --pairs "${String(raw)}" for mode "${mode}": expected integer >= ${minPairs}`);
  }
  return n;
}

function parseThresholdArg(raw) {
  if (raw === undefined || raw === null || raw === '') return 2.0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid --threshold "${String(raw)}": expected finite number >= 0`);
  }
  return n;
}

function readLoopDir(task) {
  const safeTask = assertSafeId(task, '--task');
  return join(REPO_ROOT, '.playbook-work', safeTask);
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

  const commit = readLoopCommit();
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

  const candidateName = assertSafeId(
    typeof args.candidate === 'string' ? args.candidate : `iter-${state.iterations.length + 1}`,
    '--candidate'
  );
  const hypothesis = typeof args.hypothesis === 'string' ? args.hypothesis : 'Unspecified structural hypothesis';
  const warmup = typeof args.warmup === 'string' ? args.warmup : '15s';
  const duration = typeof args.duration === 'string' ? args.duration : '30s';
  const diagDuration = typeof args['diag-duration'] === 'string' ? args['diag-duration'] : '15s';
  const mode = resolveLoopMode(args.mode);
  if (parseDuration(duration) < MIN_STEADY_SEC) {
    console.warn(`WARNING: steady duration "${duration}" < ${MIN_STEADY_SEC}s on a developer host — evaluate will return SMOKE_ONLY.`);
  }
  const pairWarmup = typeof args['pair-warmup'] === 'string' ? args['pair-warmup'] : (mode === 'ci' ? '15s' : '3s');
  const pairDuration = typeof args['pair-duration'] === 'string' ? args['pair-duration'] : (mode === 'ci' ? '30s' : '6s');
  const pairs = parsePairsArg(args.pairs, mode);
  const thresholdPct = parseThresholdArg(args.threshold);
  const autoRollback = args['auto-rollback'] === true;
  const metric = typeof args.metric === 'string' ? args.metric : 'rps';
  if (!Object.hasOwn(METRIC_REGISTRY, metric)) {
    throw new Error(`Invalid --metric "${metric}". Valid: ${Object.keys(METRIC_REGISTRY).join(', ')}`);
  }
  const metricSpec = METRIC_REGISTRY[metric];
  const higherIsBetter = metricSpec.higherIsBetter;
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
    const extractValue = metricSpec.extract;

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
        if (trial.invalidResponse) {
          throw new Error(`Invalid HTTP/transport response in ${side} trial #${i} (errors=${JSON.stringify(trial.errors)})`);
        }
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
    } catch (err) {
      console.warn(`WARNING: failed to persist perf-loop trial to ledger: ${err?.message ?? err}`);
    }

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
    crossMetricAgreement: xrayDiff?.comparable === true ? (xrayDiff?.crossMetricAgreement ?? null) : null,
    remainingTopHotspots: xrayDiff?.remainingTopHotspots?.slice(0, 5) ?? [],
    timestamp: new Date().toISOString(),
  };
  state.iterations.push(record);
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(record, null, 2));
}

const PERF_LOOP_FLAGS = {
  values: [
    'task',
    'rt',
    'scenario',
    'entry',
    'server',
    'owned',
    'pkg',
    'candidate',
    'hypothesis',
    'metric',
    'warmup',
    'duration',
    'pair-duration',
    'pair-warmup',
    'pairs',
    'threshold',
    'mode',
    'diag-duration',
    'rebuild-cmd',
    'seed',
  ],
  booleans: ['auto-rollback', 'help'],
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const cmds = new Set(['init', 'evaluate', 'status', 'rollback']);
  const cmd = argv.find((a) => cmds.has(a));
  const restArgv = cmd ? argv.filter((a, idx) => idx !== argv.indexOf(cmd)) : argv;
  const args = parseArgs(restArgv, PERF_LOOP_FLAGS);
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
    const lease = acquireRunLease({ runId: `perf-loop-rollback-${process.pid}-${Date.now()}`, outputDir: loopDir });
    try {
      restoreSnapshot(join(loopDir, 'snapshots/best'));
    } finally {
      lease.release();
    }
    console.log(`Restored owned_paths cleanly from ${join(loopDir, 'snapshots/best')}`);
  } else if (cmd === 'status') {
    const loopDir = readLoopDir(args.task);
    console.log(readFileSync(join(loopDir, 'loop-state.json'), 'utf8'));
  } else {
    throw new Error(`Unknown command "${cmd}"`);
  }
}
