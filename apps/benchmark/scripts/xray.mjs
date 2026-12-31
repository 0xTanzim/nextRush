#!/usr/bin/env node
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { NODE_SERVER_FLAGS } from '../catalog/constants.js';
import { FRAMEWORKS } from '../catalog/frameworks.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { parseArgs } from '../src/core/args.js';
import { hasBinary } from '../src/core/binary.js';
import { UsageError } from '../src/core/cli-error.js';
import { EXIT } from '../src/core/exit-codes.js';
import { REPO_ROOT, RESULTS_DIR } from '../src/core/paths.js';
import { buildExperimentManifest, buildScenarioManifest } from '../src/core/scenario-manifest.js';
import { parseDuration } from '../src/core/time.js';
import { hasOha, readOhaVersion } from '../src/drivers/oha.js';
import { readWrkVersion } from '../src/drivers/wrk.js';
import { collectBuildFreshness } from '../src/exec/built-outputs.js';
import { captureHostTelemetrySnapshot, summarizeHostTelemetryDelta } from '../src/exec/host-telemetry.js';
import { probePerfCapabilities, readSysctlText } from '../src/exec/perf-capabilities.js';
import { acquireRunLease, createUniqueOutputDir } from '../src/exec/run-lease.js';
import { checkCpuGovernorAndTurbo, expandCpuList, hostLoadAverage } from '../src/exec/system.js';
import { classifyEvidenceTier, maxHostLoadForCpus } from '../src/gates/evidence-contract.js';
import { recordXrayRun } from '../src/ledger/ledger.js';
import { MAX_CLIENT_CPU_BUSY_PCT, selectQuietestDisjointPins } from '../src/measure/cpu-busy.js';
import { readGitInfo } from '../src/measure/provenance.js';
import { parseHwlocSummary } from '../src/measure/xray-parsers.js';
import { buildXrayDiff, renderXrayDiffMarkdown } from './xray-diff.mjs';
import { buildBunPass3Args, runPass3Cpu } from './xray/pass-cpu.mjs';
import { runPass4Mem } from './xray/pass-mem.mjs';
import { resolvePass5Timings, runPass5Os } from './xray/pass-os.mjs';
import { runPass2Pmu } from './xray/pass-pmu.mjs';
import {
  classifyWireClientSaturation,
  collectInterferencePeaks,
  parseRateSweepFactors,
  runPass1Wire,
} from './xray/pass-wire.mjs';
import { renderXrayMarkdown } from './xray/report.mjs';
import { commandForRuntime, resolveTargetLaunch } from './xray/target-launch.mjs';

export { buildBunPass3Args, classifyWireClientSaturation, collectInterferencePeaks, parseRateSweepFactors, resolvePass5Timings };

function printHelp() {
  console.log(`Usage: node scripts/xray.mjs [options]

Sequential zero-observer-effect 5-layer profiler across Wire/Tail, PMU, CPU Flamegraph, GC/ELU/Memory, and OS Syscalls/Cold-Start.

Options:
  --rt <node|bun|deno>        Target runtime (default: node)
  --framework <id>            Catalog framework id (e.g. nextrush-node-class, nextrush-bun-class)
  --scenario <id>             Catalog scenario (default: hello-world)
  --server <relpath>          Server relative to catalog/servers/ (default by --rt)
  --entry <devcheck-entry>    Dev-check source entry (e.g. serve-nextrush) built with --no-minify
  --passes <csv>              Comma passes 1..5 or wire,pmu,cpu,mem,os (default: 1,2,3,4,5)
  --warmup <dur>              Clean Pass 1 warmup (default: 15s)
  --duration <dur>            Clean Pass 1 duration (default: 30s; minimum 30s unless --smoke is set)
  --smoke                     Allow short <30s wiring/parity checks (never use as performance proof)
  --diag-duration <dur>       Isolated diagnostic Pass 2-5 duration (default: 15s)
  --diag-warmup <dur>         Isolated diagnostic Pass 2-4 warmup (default: 6s)
  --connections <n>           Client connections (default: 64)
  --rate <rps>                Open-loop oha offered RPS (auto-paced if omitted)
  --slo-ms <ms>               Target SLO latency in ms for exact goodputRps (default: 5)
  --rate-sweep                Run open-loop oha rate sweep (default factors: 0.25,0.4,0.55,0.7,0.85)
  --rate-sweep-factors <csv>  Custom comma-separated load factors for --rate-sweep
  --extended-pmu              Also capture isolated L1d/L1i/dTLB/LLC cache sub-pass in Pass 2
  --tma                       Also capture split Intel TMA L1 sub-pass in Pass 2
  --frontend-pmu              Also run isolated iTLB/DSB/L1i frontend sub-pass in Pass 2
  --native                    Also capture native+JIT trace via samply
  --jit-flame                 Capture Node V8 --perf-prof + perf inject --jit + inferno folded/SVG
  --mem-interval-ms <ms>      Memory sampling interval in Pass 4 (default: 1000)
  --soak <dur>                Override Pass 4 steady duration for memory soak analysis (e.g. 120s)
  --heaptrack                 Run isolated native heaptrack sub-pass in Pass 4 when installed
  --overwrite                 Allow reusing a non-empty --out directory
  --strict                    Exit non-zero unless verdictClass is VERDICT_ELIGIBLE or PUBLISHABLE
  --mode <dev|ci>             dev (default laptop: quietest core, non-blocking sibling warnings) or ci (fail-closed release gate)
  --compare <baseline.json>   Emit Before-vs-After xray-diff.json and xray-diff.md
  --out <dir>                 Output directory (default: unique results/xray-<ts>)
  --json                      Print JSON result summary to stdout
`);
}

export const MIN_STEADY_DURATION_SEC = 30;

export function assertValidSteadyDuration(duration, allowSmoke = false) {
  const durSec = parseDuration(duration);
  if (durSec < MIN_STEADY_DURATION_SEC && allowSmoke !== true) {
    throw new UsageError(
      `Invalid --duration "${duration}" (${durSec}s): minimum steady-state duration is ${MIN_STEADY_DURATION_SEC}s for reliable CPU/PMU/tail-latency calculations.`,
      {
        code: 'E_DURATION_TOO_SHORT',
        fix: `Re-run with --duration ${MIN_STEADY_DURATION_SEC}s (or --duration 60s for publish-grade proof). Pass --smoke only for short wiring/parity checks (never as performance evidence).`,
      }
    );
  }
  return durSec;
}

export function resolveXrayMode(rawMode, strict = false) {
  if (rawMode === undefined) return strict === true ? 'ci' : 'dev';
  if (rawMode === 'dev' || rawMode === 'ci') return rawMode;
  throw new UsageError(`Invalid --mode ${JSON.stringify(rawMode)}. Expected "dev" or "ci".`, {
    code: 'E_INVALID_MODE',
    fix: 'Pass --mode dev or --mode ci (exact lowercase, no surrounding whitespace).',
  });
}

export function evaluateWireResponseIssues({ wire, scenario, sloMs = null } = {}) {
  const issues = [];
  if (wire?.status === 'INVALID_RESPONSE_ERRORS' || wire?.status === 'INVALID_DISTRIBUTION') {
    issues.push(`wire status ${wire.status}`);
  }
  const expectsError = Boolean(scenario?.expectStatus) && scenario.expectStatus >= 400;
  const ohaRes = wire?.oha;
  if (ohaRes) {
    if (ohaRes.distributionIntegrity?.valid !== true) {
      issues.push('OHA response distributions missing or malformed');
    }
    if ((ohaRes.errors?.total ?? 0) > 0) {
      issues.push(`OHA transport errors (${ohaRes.errors.total})`);
    }
    const goodputMetric = ohaRes.rates?.goodputRps ?? null;
    if (goodputMetric?.status === 'failed') {
      issues.push(`OHA goodput failed (${goodputMetric.error ?? 'invalid'})`);
    } else if (typeof sloMs === 'number' && sloMs > 0 && goodputMetric?.status === 'unavailable') {
      issues.push(`OHA goodput unavailable (${goodputMetric.error ?? 'missing_histogram'})`);
    }
    if (!expectsError && (ohaRes.errors?.nonOk ?? 0) > 0) {
      issues.push(`OHA unexpected non-2xx responses (${ohaRes.errors.nonOk})`);
    }
  }
  const wrkRes = wire?.wrk;
  if (wrkRes) {
    if (!expectsError && (wrkRes.errors?.nonOk ?? 0) > 0) {
      issues.push(`wrk unexpected non-2xx responses (${wrkRes.errors.nonOk})`);
    }
    if ((wrkRes.errors?.connect ?? 0) + (wrkRes.errors?.read ?? 0) + (wrkRes.errors?.write ?? 0) + (wrkRes.errors?.timeout ?? 0) > 0) {
      issues.push('wrk socket errors observed');
    }
  }
  return issues;
}

export function buildDiagnosticCompleteness(passesSet, passesOut = {}) {
  const passEntries = [
    [1, 'wire'],
    [2, 'pmu'],
    [3, 'cpu'],
    [4, 'mem'],
    [5, 'os'],
  ];
  const byPass = {};
  let allRequestedComplete = true;
  for (const [num, name] of passEntries) {
    const requested = passesSet instanceof Set ? passesSet.has(num) || passesSet.has(name) : Array.isArray(passesSet) && (passesSet.includes(num) || passesSet.includes(name));
    const data = passesOut?.[name] ?? null;
    const status = data?.status ?? (requested ? 'MISSING' : 'SKIPPED');
    const complete = !requested || status === 'OK';
    if (requested && !complete) allRequestedComplete = false;
    byPass[name] = {
      requested,
      status,
      complete,
      reasons: Array.isArray(data?.statusReasons) ? data.statusReasons : data?.reason ? [data.reason] : [],
    };
  }
  return { byPass, allRequestedComplete };
}

function resolvePasses(raw) {
  const map = { '1': 1, wire: 1, '2': 2, pmu: 2, '3': 3, cpu: 3, '4': 4, mem: 4, '5': 5, os: 5 };
  if (typeof raw !== 'string' || !raw.trim()) return new Set([1, 2, 3, 4, 5]);
  const out = new Set();
  for (const tok of raw.split(',')) {
    const k = tok.trim().toLowerCase();
    if (!k) continue;
    if (!Object.hasOwn(map, k)) {
      throw new Error(`Unknown pass "${tok.trim()}" in --passes. Valid: 1,2,3,4,5,wire,pmu,cpu,mem,os`);
    }
    out.add(map[k]);
  }
  if (out.size === 0) throw new Error('No valid passes specified in --passes.');
  return out;
}

function readHwlocTopology() {
  if (!hasBinary('lstopo-no-graphics')) return null;
  try {
    const res = spawnSync('lstopo-no-graphics', ['--of', 'console'], { encoding: 'utf8', timeout: 5_000 });
    return res.status === 0 ? parseHwlocSummary(res.stdout) : null;
  } catch {
    return null;
  }
}

export async function runXray(rawArgs = {}) {
  const fwSpec = typeof rawArgs.framework === 'string' ? FRAMEWORKS[rawArgs.framework] : null;
  if (typeof rawArgs.framework === 'string' && !fwSpec) {
    throw new Error(`Unknown framework "${rawArgs.framework}". Available: ${Object.keys(FRAMEWORKS).join(', ')}`);
  }
  const rt = typeof rawArgs.rt === 'string' ? rawArgs.rt : (fwSpec?.runtime ?? 'node');
  const scenarioId = typeof rawArgs.scenario === 'string' ? rawArgs.scenario : 'hello-world';
  const scenario = SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    throw new Error(`Unknown scenario "${scenarioId}". Available: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  }

  const passes = resolvePasses(rawArgs.passes);
  const warmup = typeof rawArgs.warmup === 'string' ? rawArgs.warmup : '15s';
  const duration = typeof rawArgs.duration === 'string' ? rawArgs.duration : '30s';
  const diagDuration = typeof rawArgs['diag-duration'] === 'string' ? rawArgs['diag-duration'] : '15s';
  const diagWarmup = typeof rawArgs['diag-warmup'] === 'string' ? rawArgs['diag-warmup'] : '6s';
  const connections = Number(rawArgs.connections ?? 64);
  const offeredRate = rawArgs.rate ? Number(rawArgs.rate) : null;
  const sloMs = rawArgs['slo-ms'] ? Number(rawArgs['slo-ms']) : 5;
  const rateSweepFactors = parseRateSweepFactors(
    rawArgs['rate-sweep-factors'] ?? (rawArgs['rate-sweep'] === true ? true : null)
  );
  const durSec = assertValidSteadyDuration(duration, rawArgs.smoke === true);
  const warmSec = parseDuration(warmup);
  if (durSec < MIN_STEADY_DURATION_SEC) {
    console.warn(`WARNING: --smoke active with steady duration "${duration}" (${durSec}s < ${MIN_STEADY_DURATION_SEC}s) — wiring/parity only; use --duration ${MIN_STEADY_DURATION_SEC}s or longer for accurate CPU/PMU results.`);
  }
  const mode = resolveXrayMode(rawArgs.mode, rawArgs.strict === true);
  const pins = await selectQuietestDisjointPins({ sampleMs: 500 });
  const threads = Math.max(1, expandCpuList(pins.clientPin || '0').length || 2);
  const gov = checkCpuGovernorAndTurbo();
  const gitInfo = readGitInfo({ cwd: REPO_ROOT, short: true });
  const leaseHandle = rawArgs.leaseHeld === true
    ? { lease: null, release() {} }
    : acquireRunLease({
        runId: `xray-${process.pid}-${Date.now()}`,
        plannedCpuPlacement: { server: pins.serverPin, client: pins.clientPin, reserved: pins.reservedPin, enforcement: 'planned_not_enforced' },
        outputDir: typeof rawArgs.out === 'string' ? resolve(rawArgs.out) : RESULTS_DIR,
        branch: gitInfo.branch ?? null,
        commit: gitInfo.commit ?? null,
      });

  let outDir = null;
  let workDir = null;
  try {
    outDir = typeof rawArgs.out === 'string' ? resolve(rawArgs.out) : createUniqueOutputDir(RESULTS_DIR, 'xray');
    if (typeof rawArgs.out === 'string' && existsSync(outDir) && rawArgs.overwrite !== true && readdirSync(outDir).length > 0) {
      throw new Error(`Output directory ${outDir} is not empty. Pass --overwrite to reuse it or omit --out for a unique directory.`);
    }
    mkdirSync(outDir, { recursive: true });
    workDir = mkdtempSync(join(tmpdir(), 'nextrush-xray-'));

    const target = resolveTargetLaunch(
      rt,
      {
        serverRel: typeof rawArgs.server === 'string' ? rawArgs.server : (fwSpec?.file ?? null),
        entry: typeof rawArgs.entry === 'string' ? rawArgs.entry : null,
        built: rawArgs.built === true,
      },
      workDir
    );
    const buildFreshness = target.mode === 'catalog-server' ? collectBuildFreshness(REPO_ROOT) : { checked: false, staleCount: 0, stale: [], fingerprint: null };
    const loadAvgStart = hostLoadAverage();
    const perfCapabilities = probePerfCapabilities();
    const telemetryStart = captureHostTelemetrySnapshot();
    const runStartMs = Date.now();
    const runtimeVersion = execSync(`${commandForRuntime(rt)} --version`, { encoding: 'utf8' }).trim().split('\n')[0];
    const toolsInfo = {
      wrk: hasBinary('wrk') ? readWrkVersion() : null,
      wrk2: hasBinary('wrk2'),
      oha: hasOha() ? readOhaVersion() : null,
      h2load: hasBinary('h2load'),
      inferno: hasBinary('inferno-collapse-perf'),
      hwloc: hasBinary('lstopo-no-graphics'),
      hotspot: hasBinary('hotspot'),
      traceCmd: hasBinary('trace-cmd'),
      bpftool: hasBinary('bpftool'),
    };
    const scenarioManifest = buildScenarioManifest(scenario);
    const memIntervalMs = Math.max(250, Number(rawArgs['mem-interval-ms'] ?? 1000) || 1000);
    const soakDuration = typeof rawArgs.soak === 'string' ? rawArgs.soak : null;
    let corePkgVersion = 'unknown';
    try {
      const corePkg = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/core/package.json'), 'utf8'));
      if (typeof corePkg.version === 'string' && corePkg.version.trim()) corePkgVersion = corePkg.version.trim();
    } catch {}

    const out = {
      schema: 'nextrush-xray/v1',
      timestamp: new Date().toISOString(),
      git: gitInfo,
      runtime: rt,
      runtimeVersion,
      mode: target.mode,
      targetVersion: target.mode === 'entry' ? `workspace-${corePkgVersion}-source` : `workspace-${corePkgVersion}-catalog`,
      profileMode: mode,
      scenario: scenarioId,
      scenarioManifest,
      experimentManifest: null,
      target: target.server || target.entry,
      verdictClass: 'PENDING',
      verdictReasons: [],
      verdictWarnings: [],
      warmup,
      duration,
      diagDuration,
      diagWarmup,
      connections,
      pinning: {
        server: pins.serverPin,
        client: pins.clientPin,
        reserved: pins.reservedPin,
        clientSiblings: pins.clientSiblingCpus,
        serverCpus: pins.serverCpus ?? [],
        coreBusySnapshot: pins.coreBusySnapshot ?? [],
      },
      governor: gov.governors,
      buildFreshness,
      host: {
        hwloc: readHwlocTopology(),
        loadAvgStart,
        loadAvgEnd: null,
        noTurbo: readSysctlText('/sys/devices/system/cpu/intel_pstate/no_turbo'),
        epp: readSysctlText('/sys/devices/system/cpu/cpu0/cpufreq/energy_performance_preference'),
        perfEventParanoid: readSysctlText('/proc/sys/kernel/perf_event_paranoid'),
        perfCapabilities,
        telemetryStart,
        telemetryEnd: null,
        telemetryDelta: null,
        distFingerprint: buildFreshness.fingerprint ?? null,
      },
      tools: toolsInfo,
      passes: {},
    };

    if (passes.has(1)) out.passes.wire = await runPass1Wire({ target, rt, scenario, connections, threads, warmup, duration, diagDuration, offeredRate, sloMs, rateSweepFactors, pins, workDir });
    if (passes.has(2)) out.passes.pmu = await runPass2Pmu({ target, rt, scenario, connections, threads, warmup: diagWarmup, diagDuration, pins, workDir, extendedPmu: rawArgs['extended-pmu'] === true, enableTma: rawArgs.tma === true, frontendPmu: rawArgs['frontend-pmu'] === true, offeredRate });
    if (passes.has(3)) out.passes.cpu = await runPass3Cpu({ target, rt, scenario, connections, threads, warmup: diagWarmup, diagDuration, pins, outDir, workDir, enableNative: rawArgs.native === true, enableJitFlame: rawArgs['jit-flame'] === true, perfCapabilities });
    if (passes.has(4)) out.passes.mem = await runPass4Mem({ target, rt, scenario, connections, threads, warmup: diagWarmup, diagDuration, soakDuration, memIntervalMs, enableHeaptrack: rawArgs.heaptrack === true, baselineWrkRps: out.passes.wire?.wrk?.rps ?? null, pins, outDir, workDir });
    if (passes.has(5)) out.passes.os = await runPass5Os({ target, rt, scenario, connections, threads, diagDuration, pins, outDir, workDir });

    out.host.loadAvgEnd = hostLoadAverage();
    out.host.telemetryEnd = captureHostTelemetrySnapshot();
    out.host.telemetryDelta = summarizeHostTelemetryDelta(telemetryStart, out.host.telemetryEnd, Date.now() - runStartMs);
    const { clientCpuPeaks, clientSiblingNoisePeaks, serverSiblingNoisePeaks } = collectInterferencePeaks(out.passes.wire, out.passes.pmu);
    const logicalCpus = pins.logicalCpus ?? null;
    const actualSteadySec = [out.passes.wire?.wrk?.wallDurationSec, out.passes.wire?.oha?.driverDurationSec, out.passes.wire?.oha?.wallDurationSec].filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const minObservedSec = actualSteadySec.length > 0 ? Math.min(...actualSteadySec) : durSec;
    const effectiveDurationSec = minObservedSec >= durSec - 0.5 ? durSec : minObservedSec;
    const hostLoadWorst = [loadAvgStart, out.host.loadAvgEnd].filter((v) => typeof v === 'number' && Number.isFinite(v));
    const wireResponseIssues = evaluateWireResponseIssues({ wire: out.passes.wire, scenario, sloMs });
    const diagnosticCompleteness = buildDiagnosticCompleteness(passes, out.passes);
    const tierInfo = classifyEvidenceTier({
      passesRun: [...passes],
      durationSec: effectiveDurationSec,
      warmupSec: warmSec,
      buildFreshness,
      hostLoadAvg: hostLoadWorst.length > 0 ? Math.max(...hostLoadWorst) : null,
      logicalCpus,
      clientCpuPeaks,
      clientSiblingNoisePeaks,
      serverSiblingNoisePeaks,
      minMuxPct: out.passes.pmu?.minMuxPct ?? null,
      pmuMuxValidity: out.passes.pmu?.muxValidity ?? null,
      wireResponseIssues,
      requestedPassStatuses: mode === 'ci' ? diagnosticCompleteness.byPass : null,
      mode,
    });
    out.diagnosticCompleteness = diagnosticCompleteness;
    out.verdictClass = tierInfo.tier;
    out.verdictReasons = tierInfo.reasons;
    const warnings = [...(tierInfo.warnings ?? [])];
    if (durSec < 30) warnings.push(`short steady window (${durSec}s < 30s) — use --duration 30s or higher on noisy developer hosts`);
    const nearSatThreshold = MAX_CLIENT_CPU_BUSY_PCT * 0.9;
    const nearSat = [
      out.passes.wire?.wrk?.clientCpuPct >= nearSatThreshold ? `wrk(${out.passes.wire.wrk.clientCpuPct}%)` : null,
      out.passes.wire?.oha?.clientCpuPct >= nearSatThreshold ? `oha(${out.passes.wire.oha.clientCpuPct}%)` : null,
    ].filter(Boolean);
    if (nearSat.length > 0 && out.passes.wire?.status !== 'INVALID_CLIENT_SATURATED') {
      warnings.push(`client CPU nearing saturation ceiling (${nearSat.join(', ')}; limit <${MAX_CLIENT_CPU_BUSY_PCT}%)`);
    }
    out.verdictWarnings = warnings;
    out.host.logicalCpus = logicalCpus;
    out.host.loadCap = maxHostLoadForCpus(logicalCpus);

    out.experimentManifest = buildExperimentManifest({
      scenarioManifestHash: scenarioManifest.manifestHash,
      runtime: rt,
      runtimeVersion,
      runtimeFlags: rt === 'node' ? [...NODE_SERVER_FLAGS] : [],
      driver: hasBinary('wrk') ? 'wrk+oha' : 'oha',
      driverVersion: { wrk: toolsInfo.wrk, oha: toolsInfo.oha },
      warmup,
      duration,
      connections,
      offeredRate: out.passes.wire?.oha?.offeredRate ?? offeredRate ?? null,
      pinning: { server: pins.serverPin, client: pins.clientPin },
      buildFingerprint: buildFreshness.fingerprint ?? null,
      cgroupLimits: out.passes.mem?.ancestorCpuMax ?? null,
      sloPolicy: {
        sloMs,
        diagWarmup,
        diagDuration,
        memIntervalMs,
        soakDuration,
        rateSweepFactors,
        profilerOptions: {
          extendedPmu: rawArgs['extended-pmu'] === true,
          tma: rawArgs.tma === true,
          frontendPmu: rawArgs['frontend-pmu'] === true,
          native: rawArgs.native === true,
          jitFlame: rawArgs['jit-flame'] === true,
          heaptrack: rawArgs.heaptrack === true,
        },
        mode,
      },
      hostFingerprint: {
        noTurbo: readSysctlText('/sys/devices/system/cpu/intel_pstate/no_turbo'),
        governor: gov.governors,
        perfEventParanoid: perfCapabilities.perfEventParanoid,
      },
    });

    const outJsonPath = join(outDir, 'xray.json');
    writeFileSync(outJsonPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
    writeFileSync(join(outDir, 'xray.md'), renderXrayMarkdown(out, { rt, scenarioId, warmup, duration, diagWarmup, diagDuration, connections, mode, pins }), 'utf8');
    if (typeof rawArgs.compare === 'string' && existsSync(rawArgs.compare)) {
      const diff = buildXrayDiff(JSON.parse(readFileSync(rawArgs.compare, 'utf8')), out);
      writeFileSync(join(outDir, 'xray-diff.json'), JSON.stringify(diff, null, 2) + '\n', 'utf8');
      writeFileSync(join(outDir, 'xray-diff.md'), renderXrayDiffMarkdown(diff), 'utf8');
    }
    if (rawArgs['no-ledger'] !== true) {
      try { recordXrayRun(out, { artifactPath: outJsonPath }); } catch (err) { console.warn(`WARNING: failed to persist X-Ray run to ledger: ${err?.message ?? err}`); }
    }
    return { outDir, outJsonPath, data: out };
  } finally {
    leaseHandle.release();
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  }
}

const XRAY_FLAGS = {
  values: [
    'rt',
    'framework',
    'scenario',
    'server',
    'entry',
    'passes',
    'warmup',
    'duration',
    'diag-duration',
    'diag-warmup',
    'connections',
    'rate',
    'slo-ms',
    'rate-sweep-factors',
    'mem-interval-ms',
    'soak',
    'mode',
    'compare',
    'out',
  ],
  booleans: [
    'built',
    'rate-sweep',
    'extended-pmu',
    'tma',
    'frontend-pmu',
    'native',
    'jit-flame',
    'heaptrack',
    'overwrite',
    'smoke',
    'strict',
    'json',
    'no-ledger',
    'help',
  ],
};

if (import.meta.url === `file://${process.argv[1]}`) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2), XRAY_FLAGS);
    if (args.help) { printHelp(); process.exit(EXIT.PASS); }
    resolveXrayMode(args.mode, args.strict === true);
    if (args.duration !== undefined) {
      assertValidSteadyDuration(String(args.duration), args.smoke === true);
    }
  } catch (err) {
    console.error(`xray.mjs failed: ${err.message}${err.fix ? `\nFix: ${err.fix}` : ''}`);
    process.exit(err.exitCode ?? EXIT.USAGE);
  }
  runXray(args)
    .then(({ outDir, data }) => {
      if (args.json) console.log(JSON.stringify(data, null, 2));
      else console.log(`X-Ray complete (${data.verdictClass}) -> ${outDir}/xray.md`);
      if ((args.strict === true || data.profileMode === 'ci') && !['VERDICT_ELIGIBLE', 'PUBLISHABLE'].includes(data.verdictClass)) {
        console.error(`${args.strict === true ? 'Strict mode' : 'CI mode'} rejected ${data.verdictClass} run: ${(data.verdictReasons ?? []).join('; ')}`);
        process.exit(EXIT.FAILURE);
      }
    })
    .catch((err) => { console.error(`xray.mjs failed: ${err.message}`); process.exit(err.exitCode ?? EXIT.FAILURE); });
}
