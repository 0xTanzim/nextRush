#!/usr/bin/env node

import { cpSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { LISTEN_HOST, PORT } from '../catalog/constants.js';
import { FRAMEWORKS } from '../catalog/frameworks.js';
import { PROFILES } from '../catalog/profiles.js';
import { CORE_SCENARIOS, SCENARIOS, describeSuites } from '../catalog/scenarios.js';
import { describeBenchmarkSchema, describeEstimate, estimateRuntime } from '../src/cli/benchmark-config.js';
import { parseArgs } from '../src/core/args.js';
import { collectBuildFreshness, workspaceDependencyNames } from '../src/exec/built-outputs.js';
import { acquireRunLease } from '../src/exec/run-lease.js';
import { reapStaleBenchmarkScopes, startCrashWatchdog } from '../src/exec/crash-watchdog.js';
import { buildEnvironmentFingerprint } from '../src/core/environment-fingerprint.js';
import {
  CELL_STATUS,
  DEFAULT_POLICY_CONFIG,
  PLACEMENT_STRENGTH,
  POLICY_VERSION,
  RUN_MODES,
  RUN_STATES,
  assertRunTransition,
} from '../src/core/policy.js';
import { buildSuiteManifest } from '../src/core/scenario-manifest.js';
import { probeCgroupCapabilities } from '../src/exec/cgroup-v2.js';
import { expandCpuList, readPhysicalCoreGroups } from '../src/exec/system.js';
import { CliError, exitWithError } from '../src/core/cli-error.js';
import { DRIVER_REGISTRY, listDrivers } from '../src/drivers/index.js';
import { EXIT } from '../src/core/exit-codes.js';
import { loadModelFor } from '../src/measure/load-model.js';
import { runGcSaturationPass, runRateSweepPass } from '../src/measure/optional-passes.js';
import { benchmarkFramework } from './bench-exec-single.js';
import { runRotatedComparison, rotate } from './bench-rotation.js';
import { generateArtifacts, printSummaryTable } from './report-md.js';
import { STORED_REPORT_SCHEMA } from '../src/report/report-validation.js';
import { readInstalledFrameworkVersions as readFrameworkVersions } from '../src/exec/installed-versions.js';
import { logError, routeLogsToStderr, log, logHeader, logResult, logStep, logWarn } from '../src/core/logging.js';
import { derivePublishable } from '../src/gates/publishable.js';
import { publishBlockedError, publishBlockers } from '../src/gates/publish-mode.js';
import { captureGitProvenance, captureNextRushEffectiveOptions } from '../src/measure/provenance.js';
import { REPO_ROOT, ROOT_DIR, RESULTS_DIR } from '../src/core/paths.js';
import { checkRunIdCollision } from '../src/measure/run-collision.js';
import { ERROR_SHAPE, RUN_FLAGS, describeCliOptions, describeExitCodes, renderHelp } from '../src/cli/run-cli.js';
import { PLAN_SCHEMA_VERSION, buildRunPlan, resolvePinningAsync, resolveRunInvocation } from '../src/cli/run-plan.js';
import { captureEnvironmentSnapshot, checkCpuGovernorAndTurbo, getSystemInfo, resolveClientThreads } from '../src/exec/system.js';
import { runParityCheck } from './validate-parity.js';
import { ensureDir, saveReport, saveResults } from '../src/core/fsx.js';
import { getToolVersion } from '../src/drivers/version.js';
import { normalizeDurationArg, parseDuration, sleep, timestamp } from '../src/core/time.js';

const argv = process.argv.slice(2);
const jsonMode = argv.includes('--json');
if (jsonMode) routeLogsToStderr();

function writeJson(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function inspectBuild() {
  const buildFreshness = collectBuildFreshness(REPO_ROOT, {
    entries: workspaceDependencyNames(join(ROOT_DIR, 'package.json')),
  });
  if (!buildFreshness.checked) {
    logWarn(`Build freshness could not be verified: ${buildFreshness.error}`);
  } else if (buildFreshness.staleCount > 0) {
    logWarn(
      `${buildFreshness.staleCount} package build(s) are older than their source (${buildFreshness.stale.join(', ')}) — ` +
        'this run would measure stale code. Run `pnpm build`.'
    );
  }
  return buildFreshness;
}

function parseYieldTimeoutMs(raw) {
  if (raw === undefined) return DEFAULT_POLICY_CONFIG.developer.yieldTimeoutMs;
  try {
    const normalized = normalizeDurationArg(raw);
    const ms = Math.round(parseDuration(normalized) * 1000);
    if (!Number.isFinite(ms) || ms < 0) {
      throw new Error(`out of range: ${raw}`);
    }
    return ms;
  } catch {
    throw new CliError({
      code: 'E_INVALID_YIELD_TIMEOUT',
      message: `invalid --yield-timeout value: ${JSON.stringify(raw)} (expected <number><ms|s|m|h> or bare integer seconds)`,
      fix: 'Pass a valid non-negative duration, e.g. --yield-timeout 180s or --yield-timeout 30000ms.',
      exitCode: EXIT.USAGE,
    });
  }
}

function parseMaxCellRetries(raw) {
  if (raw === undefined) return DEFAULT_POLICY_CONFIG.developer.maxCellRetries;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw new CliError({
      code: 'E_INVALID_MAX_CELL_RETRIES',
      message: `invalid --max-cell-retries value: ${JSON.stringify(raw)} (expected non-negative integer)`,
      fix: 'Pass a non-negative integer, e.g. --max-cell-retries 0 or --max-cell-retries 1.',
      exitCode: EXIT.USAGE,
    });
  }
  return Number.parseInt(text, 10);
}

let args;
let invocation;
let pins;
let yieldTimeoutMs;
let maxCellRetries;
try {
  args = parseArgs(argv, RUN_FLAGS);

  if (args.help === true || args.h === true) {
    process.stdout.write(renderHelp());
    process.exit(EXIT.PASS);
  }

  if (args.describe === true) {
    writeJson(
      describeBenchmarkSchema({
        profiles: PROFILES,
        scenarios: SCENARIOS,
        coreScenarios: CORE_SCENARIOS,
        suites: describeSuites(),
        frameworks: FRAMEWORKS,
        drivers: listDrivers(),
        options: describeCliOptions(),
        exitCodes: describeExitCodes(),
        errorShape: ERROR_SHAPE,
      })
    );
    process.exit(EXIT.PASS);
  }

  if (args.recover === true) {
    const recovery = reapStaleBenchmarkScopes();
    writeJson({ ok: true, recovery });
    process.exit(EXIT.PASS);
  }

  yieldTimeoutMs = parseYieldTimeoutMs(args['yield-timeout']);
  maxCellRetries = parseMaxCellRetries(args['max-cell-retries']);

  invocation = resolveRunInvocation(args);
  pins = await resolvePinningAsync(args);
} catch (error) {
  exitWithError(error, { json: jsonMode });
}

const {
  profileName,
  baseProfile,
  profile,
  perfConfig,
  requestedTool,
  toolName,
  connections,
  frameworkIds,
  scenarios,
  suiteMode,
  runs: effectiveRuns,
  rotated: useRotation,
} = invocation;
const resultsRoot = typeof args['results-dir'] === 'string' ? resolve(args['results-dir']) : RESULTS_DIR;
const rawPort = args.port ?? process.env.NR_BENCH_PORT;
const listenPort = rawPort !== undefined ? Number.parseInt(String(rawPort), 10) : PORT;
if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
  exitWithError(
    new CliError({
      code: 'E_INVALID_PORT',
      message: `invalid --port value: ${JSON.stringify(rawPort)} (expected integer 1-65535)`,
      fix: 'Pass a valid TCP port number, e.g. --port 8080.',
      exitCode: EXIT.USAGE,
    }),
    { json: jsonMode }
  );
}
const durationValue = invocation.duration;
const { pinCores, clientPinCores } = pins;
const skipValidate = args['no-validate'] === true;
const enableTraceGc = args['trace-gc'] === true;
const shuffleOrder = args.shuffle === true;
const diagnosticSaturation = args['diagnostic-saturation'] === true;

if (args.plan === true) {
  const plan = buildRunPlan(invocation, {
    args,
    pins,
    environmentStart: captureEnvironmentSnapshot(),
    buildFreshness: inspectBuild(),
  });
  plan.toolAvailable = DRIVER_REGISTRY[toolName]?.isAvailable() ?? false;
  writeJson({ ok: true, schemaVersion: PLAN_SCHEMA_VERSION, plan });
  process.exit(EXIT.PASS);
}

if (pinCores && clientPinCores && pins.sharesPhysicalCore) {
  logWarn(`Server pin (${pinCores}) and client pin (${clientPinCores}) share a physical core (SMT sibling contention)!`);
}
for (const warning of checkCpuGovernorAndTurbo().warnings) {
  logWarn(warning);
}

if (shuffleOrder && frameworkIds.length > 1) {
  for (let i = frameworkIds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [frameworkIds[i], frameworkIds[j]] = [frameworkIds[j], frameworkIds[i]];
  }
}

function assertToolAvailable() {
  const driver = DRIVER_REGISTRY[toolName];
  if (driver?.isAvailable()) return;
  throw new CliError({
    code: 'E_TOOL_MISSING',
    message: `load driver "${toolName}"${requestedTool ? ' (requested with --tool)' : ''} is not installed`,
    fix: `Install ${toolName}, or choose another driver with --tool (wrk, oha, wrk2).`,
    exitCode: EXIT.MISSING_TOOL,
  });
}

const resolvedMode = typeof args.mode === 'string'
  ? args.mode
  : invocation.publish === true
    ? RUN_MODES.CONTROLLED
    : RUN_MODES.DEVELOPER;

function hasFrameworkContention(frameworkResults) {
  if (!frameworkResults || typeof frameworkResults !== 'object') return false;
  for (const scenario of Object.values(frameworkResults.scenarios ?? {})) {
    for (const cell of Object.values(scenario?.concurrencyResults ?? {})) {
      if (cell?.evidence?.validity?.status === CELL_STATUS.INVALID_CONTAMINATED) return true;
      for (const run of cell?.runs ?? []) {
        if (run?.evidence?.validity?.status === CELL_STATUS.INVALID_CONTAMINATED) return true;
        const events = Array.isArray(run?.evidence?.contaminationEvents) ? run.evidence.contaminationEvents : [];
        if (events.some((ev) => ev?.severity === 'disqualifying' || ev?.severity === 'hard')) return true;
      }
    }
  }
  return false;
}

const TERMINAL_RUN_STATES = new Set([
  RUN_STATES.COMPLETED,
  RUN_STATES.ABORTED,
  RUN_STATES.CLEANUP_UNVERIFIED,
]);

async function main() {
  const runId = timestamp();
  const resultsDir = join(resultsRoot, runId);
  const stateTransitions = [];
  let currentRunState = RUN_STATES.INIT;
  const transitionRunState = (nextState, reason = null) => {
    const from = currentRunState;
    const to = assertRunTransition(from, nextState);
    stateTransitions.push({
      from,
      to,
      at: new Date().toISOString(),
      ...(reason ? { reason } : {}),
    });
    currentRunState = to;
    return to;
  };
  const abortRunState = (reason) => {
    if (TERMINAL_RUN_STATES.has(currentRunState)) return;
    if (currentRunState === RUN_STATES.WARMUP || currentRunState === RUN_STATES.CELL_READY || currentRunState === RUN_STATES.YIELD_OR_COOLDOWN) {
      transitionRunState(RUN_STATES.FINALISING, reason);
    }
    if (!TERMINAL_RUN_STATES.has(currentRunState)) {
      transitionRunState(RUN_STATES.ABORTED, reason);
    }
  };

  transitionRunState(RUN_STATES.PREFLIGHT);
  assertToolAvailable();
  reapStaleBenchmarkScopes();
  const lease = acquireRunLease({
    runId,
    mode: resolvedMode,
    outputDir: resultsDir,
    plannedCpuPlacement: { server: pinCores ?? null, client: clientPinCores ?? null, enforcement: 'planned_not_enforced' },
  });
  transitionRunState(RUN_STATES.LEASE_ACQUIRED);
  const watchdog = startCrashWatchdog({
    runId,
    useScope: args.cgroup !== 'off',
  });
  try {
  const activeTool = toolName;

  const environmentStart = captureEnvironmentSnapshot();
  const buildFreshness = inspectBuild();

  const targetHostEnv = process.env.TARGET_HOST?.trim();
  const hasRemoteAgent = Boolean(process.env.REMOTE_AGENT_URL?.trim());
  const detectedTopology =
    hasRemoteAgent ||
    (targetHostEnv && targetHostEnv !== LISTEN_HOST && targetHostEnv !== '127.0.0.1' && targetHostEnv !== 'localhost')
      ? 'two-machine'
      : 'single-machine';

  if (invocation.publish) {
    const blockers = publishBlockers({
      toolName: activeTool,
      buildFreshness,
      environmentStart,
      topology: detectedTopology,
      clientPinCores,
      sampleAllClientCpus: hasRemoteAgent,
    });
    if (blockers.length > 0) throw publishBlockedError(blockers);
  }

  logHeader('NextRush Professional Benchmark');
  log(`Profile:      ${profileName} — ${profile.description}`);
  log(`Publishable:  ${profile.publishable ? 'yes, if this run stays compliant' : 'NO (dev/stress profile)'}`);
  log(`Tool:         ${activeTool}`);
  log(`Duration:     ${durationValue} per test`);
  log(`Connections:  ${connections.join(', ')}`);
  const estimate = describeEstimate(estimateRuntime({
    effectiveProfile: { ...profile, duration: durationValue },
    scenarios,
    connections,
    frameworkCount: frameworkIds.length,
    runs: effectiveRuns,
    rotated: useRotation,
    parity: !skipValidate && frameworkIds.length > 1,
  }));

  log(`Runs:         ${effectiveRuns} per configuration`);
  log(`Scenarios:    ${scenarios.length}${suiteMode ? ` (suite: ${suiteMode})` : ''}`);
  log(`Frameworks:   ${frameworkIds.map((id) => FRAMEWORKS[id].name).join(', ')}`);
  log(`CPU pinning:  ${pinCores ? `cores ${pinCores}` : 'off'}`);
  log(`Client pin:   ${clientPinCores ? `cores ${clientPinCores}` : 'off'}`);
  log(`Perf stats:   ${perfConfig.enabled ? 'on (perf stat)' : 'off'}`);
  log(`Est. runtime: ~${estimate.totalMinutes} min (measuring ${estimate.measureMinutes}, warmup ${estimate.warmupMinutes}, pauses ${estimate.pauseAndCooldownMinutes}, harness ${estimate.harnessOverheadMinutes})`);
  log(`Run ID:       ${runId}`);

  if (estimate.totalMinutes > 30) {
    logWarn(`Estimated runtime is ~${Math.round(estimate.totalMinutes)} min. Narrow it with --suite core or --scenario <id>; --plan previews the estimate without running.`);
  }

  if (!profile.publishable) {
    logWarn('This profile is NOT publishable — use --profile full for numbers that leave the repo.');
  }

  let parityOutcome;
  if (skipValidate) {
    parityOutcome = { validated: false, passed: false, skippedReason: '--no-validate was passed', failures: [], backlog: null };
  } else if (frameworkIds.length <= 1) {
    parityOutcome = {
      validated: false,
      passed: false,
      skippedReason: 'single-framework run — cross-server parity does not apply',
      failures: [],
      backlog: null,
    };
  } else {
    const { ok, failures, backlog } = await runParityCheck(frameworkIds);
    if (!ok) {
      logError('Parity validation failed — servers are not doing identical work. Aborting.');
      for (const failure of failures) logError(failure);
      logError('Fix the mismatches (or re-run with --no-validate to bypass, not advised).');
      abortRunState('parity_failed');
      process.exitCode = EXIT.FAILURE;
      return;
    }
    parityOutcome = { validated: true, passed: true, skippedReason: null, failures: [], backlog };
  }

  logHeader('System Information');
  const sysInfo = {
    ...getSystemInfo(),
    toolVersion: getToolVersion(activeTool),
    cpuPinning: pinCores ? `cores ${pinCores}` : 'off',
    physicalCoreGroups: readPhysicalCoreGroups(),
    allowedCpuSet: expandCpuList(clientPinCores ?? pinCores ?? '') || null,
  };
  if (hasRemoteAgent) {
    try {
      const headers = process.env.NB_AGENT_TOKEN ? { 'x-nb-token': process.env.NB_AGENT_TOKEN } : {};
      const resp = await fetch(`${process.env.REMOTE_AGENT_URL.trim().replace(/\/+$/, '')}/v2/health`, {
        headers,
        signal: AbortSignal.timeout(3000),
      });
      if (resp.ok) {
        const health = await resp.json();
        const remoteSys = health?.system;
        if (remoteSys && typeof remoteSys === 'object') {
          if (remoteSys.bunVersion) sysInfo.bunVersion = remoteSys.bunVersion;
          if (remoteSys.nodeVersion) sysInfo.nodeVersion = remoteSys.nodeVersion;
          if (remoteSys.cpuModel) sysInfo.cpuModel = remoteSys.cpuModel;
          if (typeof remoteSys.cpuCores === 'number') sysInfo.cpuCores = remoteSys.cpuCores;
        }
      }
    } catch {
      logWarn('Could not fetch remote server system info from /v2/health; using local host metadata.');
    }
  }
  if (!Array.isArray(sysInfo.allowedCpuSet) || sysInfo.allowedCpuSet.length === 0) {
    try {
      const { readFileSync } = await import('node:fs');
      const status = readFileSync(`/proc/${process.pid}/status`, 'utf8');
      const match = /^Cpus_allowed_list:\s*(.+)$/m.exec(status);
      sysInfo.allowedCpuSet = match ? expandCpuList(match[1].trim()) : [];
    } catch {
      sysInfo.allowedCpuSet = [];
    }
  }
  for (const [key, val] of Object.entries(sysInfo)) logResult(key, val);

  const runs = effectiveRuns;
  if (runs !== invocation.baseRuns) {
    log(`ℹ Aligning runs ${profile.runs} → ${runs} for exact position balance across ${frameworkIds.length} frameworks.`, 'dim');
  }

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

  log(
    `Position control: ${useRotation ? 'rotated (counterbalanced across repeats)' : shuffleOrder ? 'shuffled (one-shot, not counterbalanced)' : 'fixed — NOT publishable as a ranking'}`
  );
  transitionRunState(RUN_STATES.RESOURCE_PLAN_VERIFIED);

  const allResults = {};
  ensureDir(resultsDir);
  const passOpts = {
    port: listenPort,
    scenarios,
    connections,
    duration: durationValue,
    threads: clientThreads,
    profile,
    pinCores,
    clientPinCores,
    traceGc: enableTraceGc,
    enablePerf: perfConfig.enabled,
    perfEvents: perfConfig.events,
    runId,
    rate: invocation.rate,
    mode: resolvedMode,
    cgroup: args.cgroup,
    watchdog,
    yieldTimeoutMs,
    maxCellRetries,
  };

  let positionLog = null;
  let plannedPositionLog = null;
  if (useRotation) {
    plannedPositionLog = Array.from({ length: runs }, (_, repeat) => ({
      repeat,
      order: rotate(frameworkIds, repeat),
    }));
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
        let waitMs = profile.cooldownMs;
        if (resolvedMode === RUN_MODES.DEVELOPER && yieldTimeoutMs > 0 && hasFrameworkContention(frameworkResults)) {
          const cappedWaitMs = Math.min(Math.max(waitMs, 500), yieldTimeoutMs);
          logWarn(`Developer-mode contention detected after ${frameworkId}; yielding/cooling down ${cappedWaitMs}ms (cap=${yieldTimeoutMs}ms, retries=${maxCellRetries}).`);
          waitMs = cappedWaitMs;
        }
        logStep(`Cooling down ${waitMs / 1000}s...`);
        await sleep(waitMs);
      }
    }
  }

  const rateSweep =
    invocation.rateSweep === true
      ? await runRateSweepPass({
          frameworkIds,
          scenarios,
          allResults,
          connections,
          profile,
          duration: durationValue,
          pinCores,
          clientPinCores,
          clientThreads,
          port: listenPort,
          runId,
          rates: invocation.sweepRates,
        })
      : null;

  const gcSaturation =
    invocation.gcPass === true
      ? await runGcSaturationPass({
          frameworkIds,
          scenarios,
          connections,
          profile,
          duration: durationValue,
          pinCores,
          clientPinCores,
          clientThreads,
          port: listenPort,
          runId,
          toolName: activeTool,
        })
      : null;

  const environmentEnd = captureEnvironmentSnapshot();

  const topology = detectedTopology;

  const cgroupCaps = probeCgroupCapabilities();
  const placementStrengthObserved =
    args.cgroup !== 'off' && cgroupCaps.cgroupV2Mounted && cgroupCaps.systemdRunAvailable
      ? cgroupCaps.cpusetDelegated
        ? PLACEMENT_STRENGTH.ISOLATED_VERIFIED
        : PLACEMENT_STRENGTH.CGROUP_CONTAINED
      : pinCores
        ? PLACEMENT_STRENGTH.AFFINITY_ONLY
        : PLACEMENT_STRENGTH.UNVERIFIED;
  const suiteManifest = buildSuiteManifest(scenarios);

  transitionRunState(RUN_STATES.FINALISING);
  logHeader('Generating Report');
  const runConfiguration = {
    mode: resolvedMode,
    policyVersion: POLICY_VERSION,
    yieldTimeoutMs,
    maxCellRetries,
    stateTransitions,
    placementStrength: placementStrengthObserved,
    cgroupWeights: resolvedMode === 'developer' ? DEFAULT_POLICY_CONFIG.developer.cgroupWeights : DEFAULT_POLICY_CONFIG.controlled.cgroupWeights,
    suiteManifest,
    profile: profileName,
    profilePublishable: baseProfile.publishable === true,
    topology,
    tool: activeTool,
    loadModel: loadModelFor(activeTool, invocation.rate),
    offeredRate: invocation.rate,
    diagnosticSaturation,
    environmentStart,
    environmentEnd,
    buildFreshness,
    duration: durationValue,
    connections,
    runs,
    threads: clientThreads,
    threadsRequested: profile.threads,
    clientPinnedCpus: pinnedCpus,
    logicalCpus: sysInfo.cpuCores,
    hostLoadAvgAtStart: environmentStart.hostLoadAvg,
    warmupDuration: profile.warmupDuration,
    scenarioWarmupDuration: profile.scenarioWarmupDuration,
    cooldownMs: profile.cooldownMs,
    pauseBetweenTestsMs: profile.pauseBetweenTestsMs,
    pinCores,
    clientPinCores,
    traceGc: enableTraceGc,
    positionControl: useRotation ? 'rotated' : shuffleOrder ? 'shuffled' : 'fixed',
    plannedPositionLog,
    positionLog,
    order: shuffleOrder ? 'shuffled' : 'fixed',
    parity: parityOutcome,
    scenarios: scenarios.map((s) => s.id),
    frameworks: frameworkIds,
    scenarioConnectionCaps: Object.fromEntries(
      scenarios.filter((s) => typeof s.maxConnections === 'number').map((s) => [s.id, s.maxConnections])
    ),
    frameworkVersions: readFrameworkVersions(),
    nextrushEffectiveOptions: captureNextRushEffectiveOptions({ host: LISTEN_HOST }),
  };
  const publishableOutcome = derivePublishable(runConfiguration, allResults);
  if (publishableOutcome.positionBalance) {
    runConfiguration.positionBalance = publishableOutcome.positionBalance;
  }
  if (!publishableOutcome.publishable) {
    logWarn(`Not publishable: ${publishableOutcome.reason}`);
  }

  const report = {
    schemaVersion: STORED_REPORT_SCHEMA,
    runId,
    timestamp: new Date().toISOString(),
    profile: profileName,
    publishable: publishableOutcome.publishable,
    publishableReason: publishableOutcome.reason,
    ...(publishableOutcome.competitorTimeouts ? { competitorTimeouts: publishableOutcome.competitorTimeouts } : {}),
    git: captureGitProvenance(),
    tool: activeTool,
    system: sysInfo,
    configuration: runConfiguration,
    results: allResults,
    ...(rateSweep ? { rateSweep } : {}),
    ...(gcSaturation ? { gcSaturation } : {}),
  };
  report.environmentFingerprint = buildEnvironmentFingerprint(report);

  const collision = checkRunIdCollision(resultsRoot, runId, report);
  if (collision.collision && !collision.identical) {
    logError(
      `Run ID "${runId}" collides with existing directory "${collision.existingDir}" (different content). ` +
        'Refusing to overwrite or duplicate — this is the exact defect that produced ' +
        '2026-07-27T15-42-22/15-42-50 as two directories embedding the same run_id.'
    );
    abortRunState('run_id_collision');
    process.exitCode = EXIT.FAILURE;
    return;
  }
  if (collision.collision && collision.identical) {
    logWarn(`Run ID "${runId}" already exists as "${collision.existingDir}" with identical content — not duplicating.`);
    rmSync(resultsDir, { recursive: true, force: true });
    transitionRunState(RUN_STATES.COMPLETED, 'identical_existing_run');
    process.exitCode = EXIT.PASS;
    return;
  }

  const measuredCount = Object.values(allResults).filter((entry) => !entry?.error).length;
  if (measuredCount > 0 && !(invocation.publish && !publishableOutcome.publishable)) {
    transitionRunState(RUN_STATES.COMPLETED);
  } else {
    transitionRunState(RUN_STATES.ABORTED, measuredCount === 0 ? 'all_frameworks_failed' : 'not_publishable');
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

  const latestDir = join(resultsRoot, 'latest');
  const latestStage = join(resultsRoot, `.latest.${process.pid}.${Date.now()}.tmp`);
  const latestPrev = join(resultsRoot, `.latest.prev.${process.pid}.${Date.now()}`);
  cpSync(resultsDir, latestStage, { recursive: true });
  try {
    if (existsSync(latestDir)) renameSync(latestDir, latestPrev);
    renameSync(latestStage, latestDir);
    if (existsSync(latestPrev)) rmSync(latestPrev, { recursive: true, force: true });
  } catch (err) {
    if (existsSync(latestStage)) rmSync(latestStage, { recursive: true, force: true });
    if (!existsSync(latestDir) && existsSync(latestPrev)) renameSync(latestPrev, latestDir);
    throw err;
  }

  logHeader('Benchmark Complete');
  log(`Results: ${resultsDir}`);
  log(`Report:  ${join(resultsDir, 'REPORT.md')}`);
  const summaryResults = Object.fromEntries(
    Object.entries(allResults).filter(([, fw]) => {
      if (!fw || fw.error) return true;
      const scenariosObj = fw.scenarios ?? {};
      const sc = scenariosObj['hello-world'] || scenariosObj[Object.keys(scenariosObj)[0]];
      if (!sc?.concurrencyResults) return false;
      const levels = Object.keys(sc.concurrencyResults);
      const last = sc.concurrencyResults[levels[levels.length - 1]];
      return Boolean(last?.stats && typeof last.stats.mean === 'number');
    })
  );
  if (Object.keys(summaryResults).length > 0) {
    printSummaryTable(summaryResults);
  } else {
    logWarn('No valid framework stats to summarize (all runs invalid).');
  }

  if (measuredCount === 0) {
    const firstError = Object.values(allResults).find((entry) => entry?.error)?.error ?? 'unknown error';
    throw new CliError({
      code: 'E_ALL_FRAMEWORKS_FAILED',
      message: `all ${frameworkIds.length} framework(s) failed to start or measure: ${firstError}`,
      fix: 'Inspect the server error above (e.g. pass --port <free-port> if port 8080 is in use) and re-run.',
      exitCode: EXIT.FAILURE,
      details: { runId, resultsDir },
    });
  }

  if (invocation.publish && !publishableOutcome.publishable) {
    throw new CliError({
      code: 'E_NOT_PUBLISHABLE',
      message: `run completed but is not publishable: ${publishableOutcome.reason}`,
      fix: 'Resolve the stated reason and re-run; the results were still written for inspection.',
      exitCode: EXIT.FAILURE,
      details: { runId, resultsDir },
    });
  }

  if (jsonMode) {
    writeJson({
      ok: true,
      runId,
      profile: profileName,
      tool: activeTool,
      mode: resolvedMode,
      yieldTimeoutMs,
      maxCellRetries,
      stateTransitions,
      publishable: publishableOutcome.publishable,
      publishableReason: publishableOutcome.reason,
      resultsDir,
      results: allResults,
    });
  }
  } catch (err) {
    abortRunState(err?.code ?? 'run_error');
    throw err;
  } finally {
    await watchdog.disarm();
    lease.release();
  }
}

main().catch((err) => {
  if (!(err instanceof CliError)) console.error(err.stack);
  exitWithError(err, { json: jsonMode });
});
