#!/usr/bin/env node

/**
 * NextRush benchmark orchestrator.
 *
 * Usage:
 *   node scripts/run.js                          # quick, NextRush only, wrk
 *   node scripts/run.js --compare                # all frameworks
 *   node scripts/run.js --profile full           # publishable profile
 *   node scripts/run.js --tool wrk|autocannon        # explicit tool (validated)
 *   node scripts/run.js --tools autocannon           # alias for --tool
 *   node scripts/run.js --framework fastify      # specific framework
 *   node scripts/run.js --frameworks nextrush-v4,nextrush-v4-class  # explicit set (targeted comparison / CI gate)
 *   node scripts/run.js --scenario hello-world   # specific scenario
 *
 *   # --connections works with EVERY profile (quick, standard, full, stress) —
 *   # replaces just that profile's connection ladder, everything else (duration,
 *   # runs, threads) stays as the profile declares it.
 *   node scripts/run.js --connections 256              # one custom level, e.g. dev checking 256c
 *   node scripts/run.js --connections 512              # or 512c — any positive integer
 *   node scripts/run.js --profile standard --connections 256   # standard profile, only 256c
 *   node scripts/run.js --compare --connections 64,256,512     # comma list, several custom levels
 *
 *   # --duration and --time are the same flag; --time is the more discoverable
 *   # alias. Combine with --runs for a fast but still multi-run measurement.
 *   node scripts/run.js --time 5 --runs 3        # 5s per run, 3 runs — fast checkup
 *   node scripts/run.js --duration 3 --runs 3    # equivalent, --duration spelling
 *
 *   node scripts/run.js --pin 0-3                # pin servers to CPU cores (taskset)
 *   node scripts/run.js --pin 2-7 --client-pin 0-1  # ALSO pin the wrk client to a
 *                                                  # disjoint core set — isolates server
 *                                                  # CPU from client/loopback contention
 *                                                  # on one machine (router-highload-
 *                                                  # harness-fixes, performance-gate)
 *   node scripts/run.js --no-validate            # skip the parity pre-flight (not advised)
 *   node scripts/run.js --rotate                 # force position-bias counterbalancing (on by
 *                                                 # default for publishable, multi-run, multi-
 *                                                 # framework comparisons — see fix-benchmark-
 *                                                 # position-bias). Restarts every framework's
 *                                                 # server once per repeat, rotating who goes
 *                                                 # first, so no framework's mean absorbs the
 *                                                 # whole first-measured-in-the-invocation penalty.
 *   node scripts/run.js --stress --diagnostic-saturation  # explicit opt-in for adversarial-load
 *                                                  # runs — forces publishable:false regardless
 *                                                  # of run size, never masquerades as a comparison
 *
 * Quick dev/AI-agent checkup (seconds, not the full multi-hour suite):
 *   node scripts/run.js --compare --connections 256 --time 5 --runs 1
 *   node scripts/generate-report.js --stdout     # inspect the resulting report immediately
 */

import { execSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { LISTEN_HOST, PORT } from '../config/constants.js';
import { DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../config/frameworks.js';
import { DEFAULT_PROFILE, PROFILES } from '../config/profiles.js';
import { CORE_SCENARIOS, QUICK_SCENARIOS, SCENARIOS } from '../config/scenarios.js';
import {
  describeBenchmarkSchema,
  estimateRuntimeMinutes,
  resolvePerfConfig,
  resolveTimingOverrides,
} from '../config/benchmark.config.js';
import { listDrivers } from './lib/drivers/index.js';
import { benchmarkFramework } from './bench-exec-single.js';
import { runRotatedComparison } from './bench-rotation.js';
import { generateArtifacts, printSummaryTable } from './report-md.js';
import { readInstalledFrameworkVersions as readFrameworkVersions } from './lib/installed-versions.js';
import { derivePublishable } from './lib/publishable.js';
import { captureGitProvenance, captureNextRushEffectiveOptions } from './lib/provenance.js';
import { checkRunIdCollision } from './lib/run-collision.js';
import { connectionsForScenario } from './lib/scenario-connections.js';
import { runParityCheck } from './validate-parity.js';
import { selectFrameworkIds } from './lib/framework-selection.js';
import {
  allocateDisjointPins,
  checkCpuGovernorAndTurbo,
  ensureDir,
  getSystemInfo,
  getToolVersion,
  hasTaskset,
  hostLoadAverage,
  log,
  logError,
  logHeader,
  logResult,
  logStep,
  logWarn,
  parseArgs,
  parseDuration,
  pinsSharePhysicalCore,
  RESULTS_DIR,
  resolveClientThreads,
  saveReport,
  saveResults,
  sleep,
  timestamp,
} from './utils.js';

import {
  getRequestedTool,
  parseConnectionsOverride,
  parseDurationOverride,
  parseRunsOverride,
  resolveToolName,
} from './lib/run-options.js';

const args = parseArgs();

if (args.help === true || args.h === true) {
  console.log(`NextRush Benchmark Runner (nextrush-benchmark)

Quick Commands:
  pnpm --filter nextrush-benchmark describe                     Print JSON capability schema (AX)
  pnpm --filter nextrush-benchmark smoke-test                   Verify all 15 scenarios (Node + Bun)
  pnpm --filter nextrush-benchmark bench:validate               Check Node fairness parity
  pnpm --filter nextrush-benchmark bench:validate:bun           Check Bun fairness parity
  pnpm --filter nextrush-benchmark bench:modern                 Publishable core sweep (Node, ~45m)
  pnpm --filter nextrush-benchmark bench:modern:bun             Publishable core sweep (Bun, ~23m)

Fast Dev / Specific Framework Comparison:
  node scripts/run.js --frameworks nextrush-v4,hono --suite core --time 5s --runs 1 --connections 64
  node scripts/run.js --frameworks nextrush-bun,elysia-bun --scenario hello-world --time 3s --runs 3 --rotate
  node scripts/run.js --framework nextrush-v4 --scenario hello-world --tool oha --perf --time 5s --runs 1 --connections 64

Flags:
  --profile <quick|verify|modern|standard|full|stress>
  --suite <core|all>            --scenario <id>
  --rt <node|bun|binary>        --frameworks <id1,id2,...>
  --tool <wrk|oha|k6|autocannon>
  --time <5s>                   --runs <N>              --connections <64,256>
  --warmup <2s>                 --scenario-warmup <1s>
  --cooldown <ms>               --pause <ms>
  --rotate                      --perf                  --perf-events <csv>
  --pin <cpus>                  --client-pin <cpus>     --no-pin
  --no-validate                 --describe              --json
`);
  process.exit(0);
}

if (args.describe === true) {
  console.log(
    JSON.stringify(
      describeBenchmarkSchema({
        profiles: PROFILES,
        scenarios: SCENARIOS,
        coreScenarios: CORE_SCENARIOS,
        frameworks: FRAMEWORKS,
        drivers: listDrivers(),
      }),
      null,
      2
    )
  );
  process.exit(0);
}

const profileName = args.profile || DEFAULT_PROFILE;
const baseProfile = PROFILES[profileName];
if (!baseProfile) {
  logError(`Unknown profile: ${profileName}. Available: ${Object.keys(PROFILES).join(', ')}`);
  process.exit(1);
}
const profile = resolveTimingOverrides(baseProfile, args);
const perfConfig = resolvePerfConfig(args);

function detectWrk() {
  try {
    execSync('command -v wrk', { stdio: 'ignore' });
    return 'wrk';
  } catch {
    return 'autocannon';
  }
}

const requestedTool = getRequestedTool(args);
let toolName;
try {
  toolName = resolveToolName(requestedTool, detectWrk);
} catch (error) {
  logError(`${error.message}.`);
  process.exit(1);
}

let pinCores = typeof args.pin === 'string' ? args.pin : null;
let clientPinCores = typeof args['client-pin'] === 'string' ? args['client-pin'] : null;
const noPin = args['no-pin'] === true;
if (!noPin && !pinCores && !clientPinCores && process.platform === 'linux' && hasTaskset()) {
  const autoPins = allocateDisjointPins();
  pinCores = autoPins.serverPin;
  clientPinCores = autoPins.clientPin;
}
if (pinCores && clientPinCores && pinsSharePhysicalCore(pinCores, clientPinCores)) {
  logWarn(`Server pin (${pinCores}) and client pin (${clientPinCores}) share a physical core (SMT sibling contention)!`);
}
const govStatus = checkCpuGovernorAndTurbo();
for (const w of govStatus.warnings) {
  logWarn(w);
}
const skipValidate = args['no-validate'] === true;
const enableTraceGc = args['trace-gc'] === true;

let connectionsOverride;
try {
  connectionsOverride = parseConnectionsOverride(args.connections);
} catch (error) {
  logError(`${error.message}.`);
  process.exit(1);
}

const durationOverride = (() => {
  try {
    return parseDurationOverride(args);
  } catch (error) {
    logError(`${error.message}.`);
    process.exit(1);
  }
})();

const runsOverride = (() => {
  try {
    return parseRunsOverride(args.runs);
  } catch (error) {
    logError(`${error.message}.`);
    process.exit(1);
  }
})();

let frameworkIds;
try {
  frameworkIds = selectFrameworkIds({
    args,
    profileName,
    frameworks: FRAMEWORKS,
    defaultFrameworks: DEFAULT_FRAMEWORKS,
  });
} catch (error) {
  logError(`${error.message}.`);
  process.exit(1);
}

// F-L06 / fix-benchmark-position-bias: `--shuffle` randomizes the STARTING
// rotation offset once per invocation — it varies which absolute position
// each framework begins in across separate runs, but does NOT by itself
// counterbalance position within one reported comparison (a direct A/B
// showed the framework measured first in an invocation scores materially
// lower than the same framework measured later). `useRotation` below is what
// actually counterbalances; `--rotate` forces it, and it defaults on for any
// publishable, multi-run, multi-framework comparison.
const shuffleOrder = args.shuffle === true;
const diagnosticSaturation = args['diagnostic-saturation'] === true;
if (shuffleOrder && frameworkIds.length > 1) {
  for (let i = frameworkIds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [frameworkIds[i], frameworkIds[j]] = [frameworkIds[j], frameworkIds[i]];
  }
}

let scenarios;
const suiteMode = typeof args.suite === 'string' ? args.suite : null;
if (args.scenario) {
  const found = SCENARIOS.find((s) => s.id === args.scenario);
  if (!found) {
    logError(`Unknown scenario: ${args.scenario}. Available: ${SCENARIOS.map((s) => s.id).join(', ')}`);
    process.exit(1);
  }
  scenarios = [found];
} else if (suiteMode === 'core') {
  scenarios = SCENARIOS.filter((s) => CORE_SCENARIOS.includes(s.id));
} else if (profileName === 'quick') {
  scenarios = SCENARIOS.filter((s) => QUICK_SCENARIOS.includes(s.id));
} else {
  scenarios = [...SCENARIOS];
}

const connections = connectionsOverride || profile.connections;

function resolveTool() {
  if (toolName !== 'wrk') return toolName;
  try {
    execSync('command -v wrk', { stdio: 'ignore' });
    return 'wrk';
  } catch {
    if (requestedTool === 'wrk') {
      throw new Error('requested tool "wrk" is not installed; install wrk or use --tool autocannon');
    }
    logWarn('wrk is not installed. Falling back to autocannon...');
    return 'autocannon';
  }
}

async function main() {
  const runId = timestamp();
  const resultsDir = join(RESULTS_DIR, runId);

  const activeTool = resolveTool();

  logHeader('NextRush Professional Benchmark');
  log(`Profile:      ${profileName} — ${profile.description}`);
  log(`Publishable:  ${profile.publishable ? 'yes, if this run stays compliant' : 'NO (dev/stress profile)'}`);
  log(`Tool:         ${activeTool}`);
  log(`Duration:     ${durationOverride || profile.duration} per test`);
  log(`Connections:  ${connections.join(', ')}`);
  const baseRuns = runsOverride || profile.runs;
  const effectiveRuns =
    profile.publishable && frameworkIds.length > 1 && !runsOverride && baseRuns % frameworkIds.length !== 0
      ? Math.ceil(baseRuns / frameworkIds.length) * frameworkIds.length
      : baseRuns;
  const estRotation = frameworkIds.length > 1 && effectiveRuns > 1 && (args.rotate === true || profile.publishable);
  const estMin = estimateRuntimeMinutes({
    effectiveProfile: profile,
    scenarios,
    connections,
    frameworkCount: frameworkIds.length,
    runs: effectiveRuns,
    rotated: estRotation,
  });

  log(`Runs:         ${effectiveRuns} per configuration`);
  log(`Scenarios:    ${scenarios.length}${suiteMode ? ` (suite: ${suiteMode})` : ''}`);
  log(`Frameworks:   ${frameworkIds.map((id) => FRAMEWORKS[id].name).join(', ')}`);
  log(`CPU pinning:  ${pinCores ? `cores ${pinCores}` : 'off'}`);
  log(`Client pin:   ${clientPinCores ? `cores ${clientPinCores}` : 'off'}`);
  log(`Perf stats:   ${perfConfig.enabled ? 'on (perf stat)' : 'off'}`);
  log(`Est. runtime: ~${estMin.toFixed(1)} min`);
  log(`Run ID:       ${runId}`);

  if (estMin > 30) {
    logWarn(`Estimated runtime is ~${Math.round(estMin)} min. Use "--profile modern --suite core" for a ~7–10 min publishable sweep.`);
  }

  if (!profile.publishable) {
    logWarn('This profile is NOT publishable — use --profile full for numbers that leave the repo.');
  }

  // Fairness integrity gate: servers must return identical bodies/statuses first.
  let parityOutcome;
  if (skipValidate) {
    parityOutcome = { validated: false, skippedReason: '--no-validate was passed', failures: [], backlog: null };
  } else if (frameworkIds.length <= 1) {
    parityOutcome = {
      validated: false,
      skippedReason: 'single-framework run — cross-server parity does not apply',
      failures: [],
      backlog: null,
    };
  } else {
    const { ok, failures, backlog } = await runParityCheck(frameworkIds);
    if (!ok) {
      logError('Parity validation failed — servers are not doing identical work. Aborting.');
      logError('Fix the mismatches (or re-run with --no-validate to bypass, not advised).');
      process.exit(1);
    }
    parityOutcome = { validated: true, skippedReason: null, failures: [], backlog };
  }

  logHeader('System Information');
  const sysInfo = {
    ...getSystemInfo(),
    toolVersion: getToolVersion(activeTool),
    cpuPinning: pinCores ? `cores ${pinCores}` : 'off',
  };
  for (const [key, val] of Object.entries(sysInfo)) logResult(key, val);

  const runs = effectiveRuns;
  if (runs !== (runsOverride || profile.runs)) {
    log(`ℹ Aligning runs ${profile.runs} → ${runs} for exact position balance across ${frameworkIds.length} frameworks.`, 'dim');
  }

  // F-25: thread count is a profile setting and client pinning is a CLI flag, so
  // they were chosen independently and a `standard` run put wrk's 4 threads on 2
  // pinned CPUs. Oversubscribing the measuring instrument adds variance to every
  // cell — measured: 1 thread on 1 core beat 4 threads on 2.
  const { threads: clientThreads, capped: threadsCapped, pinnedCpus } = resolveClientThreads(
    profile.threads,
    clientPinCores
  );
  if (threadsCapped) {
    logWarn(
      `Load-generator threads reduced ${profile.threads} → ${clientThreads} to match the ` +
        `${pinnedCpus} CPU(s) in --client-pin ${clientPinCores} (oversubscribing the client adds ` +
        'measurement noise).'
    );
  }

  // `fix-benchmark-position-bias`: a direct A/B showed the framework measured
  // FIRST in an invocation scores materially lower than the same framework
  // measured later, reversible by swapping which one goes first. A fixed
  // order therefore cannot back a cross-framework ranking. Rotation
  // counterbalances it by restarting every framework once per repeat and
  // rotating who goes first — the correct default whenever a result might be
  // read as a ranking (more than one framework, more than one repeat).
  const rotationRequested = args.rotate === true;
  const useRotation = frameworkIds.length > 1 && runs > 1 && (rotationRequested || profile.publishable);
  log(
    `Position control: ${useRotation ? 'rotated (counterbalanced across repeats)' : shuffleOrder ? 'shuffled (one-shot, not counterbalanced)' : 'fixed — NOT publishable as a ranking'}`
  );

  const allResults = {};
  ensureDir(resultsDir);
  const passOpts = {
    port: PORT,
    scenarios,
    connections,
    duration: durationOverride || profile.duration,
    threads: clientThreads,
    profile,
    pinCores,
    clientPinCores,
    traceGc: enableTraceGc,
    enablePerf: perfConfig.enabled,
    perfEvents: perfConfig.events,
    runId,
  };

  let positionLog = null;
  if (useRotation) {
    const frameworksById = Object.fromEntries(frameworkIds.map((id) => [id, FRAMEWORKS[id]]));
    const { resultsByFramework, positionLog: log_ } = await runRotatedComparison(
      activeTool,
      frameworksById,
      frameworkIds,
      { ...passOpts, runs }
    );
    positionLog = log_;
    for (const frameworkId of frameworkIds) {
      allResults[frameworkId] = resultsByFramework[frameworkId];
      saveResults(resultsDir, `${frameworkId}.json`, resultsByFramework[frameworkId]);
    }
  } else {
    for (const frameworkId of frameworkIds) {
      logHeader(`Benchmarking: ${FRAMEWORKS[frameworkId].name}`);
      const frameworkResults = await benchmarkFramework(activeTool, FRAMEWORKS[frameworkId], {
        ...passOpts,
        frameworkId,
        runs,
      });

      allResults[frameworkId] = frameworkResults;
      saveResults(resultsDir, `${frameworkId}.json`, frameworkResults);

      if (frameworkIds.indexOf(frameworkId) < frameworkIds.length - 1) {
        logStep(`Cooling down ${profile.cooldownMs / 1000}s...`);
        await sleep(profile.cooldownMs);
      }
    }
  }

  logHeader('Generating Report');
  const runConfiguration = {
    duration: durationOverride || profile.duration,
    connections,
    runs,
    threads: clientThreads,
    threadsRequested: profile.threads,
    clientPinnedCpus: pinnedCpus,
    // Recorded so `derivePublishable` can refuse a comparison measured on a busy
    // host, and so a reader can judge the run's conditions (audit F-20).
    hostLoadAvgAtStart: hostLoadAverage(),
    warmupDuration: profile.warmupDuration,
    scenarioWarmupDuration: profile.scenarioWarmupDuration,
    cooldownMs: profile.cooldownMs,
    pauseBetweenTestsMs: profile.pauseBetweenTestsMs,
    pinCores,
    clientPinCores,
    traceGc: enableTraceGc,
    positionControl: useRotation ? 'rotated' : shuffleOrder ? 'shuffled' : 'fixed',
    positionLog,
    order: shuffleOrder ? 'shuffled' : 'fixed',
    parity: parityOutcome,
    scenarios: scenarios.map((s) => s.id),
    // A scenario measured below the declared ladder (see maxConnections) must say
    // so in the artifact — otherwise a missing cell reads as a failed measurement.
    scenarioConnectionCaps: Object.fromEntries(
      scenarios.filter((s) => typeof s.maxConnections === 'number').map((s) => [s.id, s.maxConnections])
    ),
    frameworkVersions: readFrameworkVersions(),
    nextrushEffectiveOptions: captureNextRushEffectiveOptions({ host: LISTEN_HOST }),
  };
  const publishableOutcome = derivePublishable(runConfiguration, allResults, { diagnosticSaturation });
  if (!publishableOutcome.publishable) {
    logWarn(`Not publishable: ${publishableOutcome.reason}`);
  }

  const report = {
    runId,
    timestamp: new Date().toISOString(),
    profile: profileName,
    publishable: publishableOutcome.publishable,
    publishableReason: publishableOutcome.reason,
    git: captureGitProvenance(),
    tool: activeTool,
    system: sysInfo,
    configuration: runConfiguration,
    results: allResults,
  };

  const collision = checkRunIdCollision(RESULTS_DIR, runId, report);
  if (collision.collision && !collision.identical) {
    logError(
      `Run ID "${runId}" collides with existing directory "${collision.existingDir}" (different content). ` +
        'Refusing to overwrite or duplicate — this is the exact defect that produced ' +
        '2026-07-27T15-42-22/15-42-50 as two directories embedding the same run_id.'
    );
    process.exit(1);
  }
  if (collision.collision && collision.identical) {
    logWarn(`Run ID "${runId}" already exists as "${collision.existingDir}" with identical content — not duplicating.`);
    rmSync(resultsDir, { recursive: true, force: true });
    process.exit(0);
  }

  saveResults(resultsDir, 'results.json', report);
  for (const [filename, contents] of Object.entries(
    generateArtifacts(report, {
      frameworkVersions: report.configuration.frameworkVersions,
      versionSource: 'recorded at run time',
    })
  )) {
    saveReport(resultsDir, filename, contents);
  }

  const latestDir = join(RESULTS_DIR, 'latest');
  if (existsSync(latestDir)) rmSync(latestDir, { recursive: true });
  cpSync(resultsDir, latestDir, { recursive: true });

  logHeader('Benchmark Complete');
  log(`Results: ${resultsDir}`);
  log(`Report:  ${join(resultsDir, 'REPORT.md')}`);
  printSummaryTable(allResults);

  if (args.json === true) {
    console.log(
      JSON.stringify({
        runId,
        profile: profileName,
        tool: activeTool,
        publishable: publishableOutcome.publishable,
        publishableReason: publishableOutcome.reason,
        resultsDir,
        results: allResults,
      })
    );
  }
}

main().catch((err) => {
  logError(`Benchmark failed: ${err.message}`);
  console.error(err.stack);
  process.exit(1);
});
