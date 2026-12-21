#!/usr/bin/env node
import { execSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { LISTEN_HOST, NODE_SERVER_FLAGS } from '../catalog/constants.js';
import { FRAMEWORKS } from '../catalog/frameworks.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { parseArgs } from '../src/core/args.js';
import { hasBinary } from '../src/core/binary.js';
import { METRIC_STATUS } from '../src/core/metric-status.js';
import { ROOT_DIR, REPO_ROOT, RESULTS_DIR, SERVERS_DIR } from '../src/core/paths.js';
import {
  buildExperimentManifest,
  buildScenarioManifest,
} from '../src/core/scenario-manifest.js';
import { parseDuration } from '../src/core/time.js';
import { evaluateQuantileEligibility } from '../src/gates/quantile-eligibility.js';
import {
  CACHE_PART_A_EVENTS,
  CACHE_PART_B_EVENTS,
  CORE_PERF_EVENTS,
  FRONTEND_PART_A_EVENTS,
  FRONTEND_PART_B_EVENTS,
  TMA_L1_PART_A_EVENTS,
  TMA_L1_PART_B_EVENTS,
  computeTmaL1FromParts,
  evaluateEventMuxValidity,
  hasPerf,
  parsePerfStatCsv,
} from '../src/measure/perf-stat.js';
import {
  buildOhaArgs,
  hasOha,
  parseOhaJson,
  planRefinedRateSweep,
  readOhaVersion,
  refineKneeMidpoint,
} from '../src/drivers/oha.js';
import { buildWrkScript, parseWrkOutput, readWrkVersion } from '../src/drivers/wrk.js';
import { collectBuildFreshness } from '../src/exec/built-outputs.js';
import {
  computeCgroupV2Delta,
  readAncestorCpuMax,
  readCgroupV2Metrics,
  resolveProcessCgroupV2Dir,
  verifyCgroupMembership,
  wrapWithSystemdUserScope,
} from '../src/exec/cgroup-v2.js';
import { acquireRunLease, createUniqueOutputDir } from '../src/exec/run-lease.js';
import { captureHostTelemetrySnapshot, summarizeHostTelemetryDelta } from '../src/exec/host-telemetry.js';
import { probePerfCapabilities } from '../src/exec/perf-capabilities.js';
import { wrapWithTaskset } from '../src/exec/pinning.js';
import { getFreePort, killProcessGroup, raceReady, spawnDetached } from '../src/exec/process-supervisor.js';
import { checkCpuGovernorAndTurbo, expandCpuList, hostLoadAverage } from '../src/exec/system.js';
import { classifyEvidenceTier, maxHostLoadForCpus } from '../src/gates/evidence-contract.js';
import { recordXrayRun } from '../src/ledger/ledger.js';
import { MAX_CLIENT_CPU_BUSY_PCT, selectQuietestDisjointPins, startInterferenceWindow } from '../src/measure/cpu-busy.js';
import {
  BunMemoryProvider,
  NodeMemoryProvider,
  analyzeSoakMemorySeries,
  computeObserverOverhead,
} from '../src/measure/memory-providers.js';
import { VM_HWM_LIMITATIONS, clockTicksPerSecond, parseProcStatTicks, startMetricsSampling } from '../src/measure/metrics.js';
import {
  parseCpuProfileMarkdown,
  parseDeoptLog,
  parseFoldedStacks,
  parseHwlocSummary,
  parsePidstatWait,
  parseSmapsRollup,
  parseStraceSummary,
  parseTraceGcOutput,
  summarizeV8CpuProfileJson,
} from '../src/measure/xray-parsers.js';
import { buildXrayDiff, renderXrayDiffMarkdown } from './xray-diff.mjs';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

function printHelp() {
  console.log(`Usage: node scripts/xray.mjs [options]

Sequential zero-observer-effect 5-layer profiler across Wire/Tail, PMU, CPU Flamegraph, GC/ELU/Memory, and OS Syscalls/Cold-Start.

Options:
  --rt <node|bun|deno>        Target runtime (default: node)
  --framework <id>            Catalog framework id (e.g. nextrush-v4-class, nextrush-bun-class)
  --scenario <id>             Catalog scenario (default: hello-world)
  --server <relpath>          Server relative to catalog/servers/ (default by --rt)
  --entry <devcheck-entry>    Dev-check source entry (e.g. serve-nextrush) built with --no-minify
  --passes <csv>              Comma passes 1..5 or wire,pmu,cpu,mem,os (default: 1,2,3,4,5)
  --warmup <dur>              Clean Pass 1 warmup (default: 15s)
  --duration <dur>            Clean Pass 1 duration (default: 30s; >=30s required for verdict)
  --diag-duration <dur>       Isolated diagnostic Pass 2-5 duration (default: 15s)
  --diag-warmup <dur>         Isolated diagnostic Pass 2-4 warmup (default: 6s)
  --connections <n>           Client connections (default: 64)
  --rate <rps>                Open-loop oha offered RPS (auto-paced if omitted)
  --slo-ms <ms>               Target SLO latency in ms for exact goodputRps (default: 5)
  --rate-sweep [csv]          Run open-loop oha rate sweep (default: 0.25,0.4,0.55,0.7,0.85 + midpoint knee)
  --extended-pmu              Also capture isolated L1d/L1i/dTLB/LLC cache sub-pass in Pass 2
  --tma                       Also run isolated Coffee Lake Intel TMA L1 pass in Pass 2
  --frontend-pmu              Also run isolated iTLB/DSB/L1i frontend sub-pass in Pass 2
  --native                    Also capture native+JIT trace via samply
  --jit-flame                 Capture Node V8 --perf-prof + perf inject --jit + inferno folded/SVG
  --mem-interval-ms <ms>      Memory sampling interval in Pass 4 (default: 1000)
  --soak <dur>                Override Pass 4 steady duration for memory soak analysis (e.g. 120s)
  --heaptrack                 Run isolated native heaptrack sub-pass in Pass 4 when installed
  --strict                    Exit non-zero unless verdictClass is VERDICT_ELIGIBLE or PUBLISHABLE
  --mode <dev|ci>             dev (default laptop: quietest core, non-blocking sibling warnings) or ci (fail-closed release gate; exits 1 unless VERDICT_ELIGIBLE/PUBLISHABLE)
  --bpf                       Also run bpftrace off-CPU/syscall probe when permitted
  --compare <baseline.json>   Emit Before-vs-After xray-diff.json and xray-diff.md
  --out <dir>                 Output directory (default: results/xray-<ts>)
  --json                      Print JSON result summary to stdout
`);
}

function resolvePasses(raw) {
  const map = { '1': 1, wire: 1, '2': 2, pmu: 2, '3': 3, cpu: 3, '4': 4, mem: 4, '5': 5, os: 5 };
  if (typeof raw !== 'string' || !raw.trim()) return new Set([1, 2, 3, 4, 5]);
  const out = new Set();
  for (const tok of raw.split(',')) {
    const k = tok.trim().toLowerCase();
    if (map[k]) out.add(map[k]);
  }
  return out.size > 0 ? out : new Set([1, 2, 3, 4, 5]);
}

function readGitInfo() {
  try {
    const commit = execSync('git rev-parse --short HEAD', { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
    const dirty = execSync('git status --porcelain', { cwd: REPO_ROOT, encoding: 'utf8' }).trim().length > 0;
    return { commit, branch, dirty };
  } catch {
    return { commit: 'unknown', branch: 'unknown', dirty: null };
  }
}

function readProcCpuTicks(pid) {
  try {
    return parseProcStatTicks(readFileSync(`/proc/${pid}/stat`, 'utf8'))?.ticks ?? null;
  } catch {
    return null;
  }
}

function readSmapsFile(pid) {
  try {
    return parseSmapsRollup(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'));
  } catch {
    return null;
  }
}

function resolveTargetLaunch(rt, { serverRel, entry, built = false }, tmpWorkDir) {
  if (entry) {
    const buildScript = join(ROOT_DIR, 'suites/dev-check/lib/build.ts');
    const entryPath = join(ROOT_DIR, 'suites/dev-check/entries', `${entry}.ts`);
    const target = rt === 'node' ? 'node' : 'bun';
    const outFile = join(tmpWorkDir, `${entry}.${target}.js`);
    const bArgs = [buildScript, entryPath, outFile, target, '--no-minify'];
    if (built) bArgs.push('--built');
    const b = spawnSync('bun', bArgs, { encoding: 'utf8', timeout: 30_000 });
    if (b.status !== 0) {
      throw new Error(`Failed to bundle entry ${entry}: ${b.stderr || b.stdout}`);
    }
    return { mode: 'entry', entry, file: outFile, baseArgs: rt === 'deno' ? ['run', '--allow-all', '--quiet', outFile] : [outFile] };
  }

  const defaultMap = { node: 'node/nextrush-v4.js', bun: 'bun/nextrush-bun.js', deno: 'deno/nextrush-deno.js' };
  const rel = serverRel || defaultMap[rt];
  if (!rel) {
    return resolveTargetLaunch(rt, { entry: 'serve-nextrush' }, tmpWorkDir);
  }
  const serverPath = join(SERVERS_DIR, rel);
  if (!existsSync(serverPath)) {
    throw new Error(`Server file not found: ${serverPath}`);
  }
  const denoConfigPath = join(dirname(serverPath), 'deno.json');
  const denoArgs = existsSync(denoConfigPath)
    ? ['run', '--allow-all', '--quiet', '--config', denoConfigPath, serverPath]
    : ['run', '--allow-all', '--quiet', serverPath];
  return {
    mode: 'catalog-server',
    server: rel,
    file: serverPath,
    baseArgs: rt === 'node' ? [...NODE_SERVER_FLAGS, serverPath] : rt === 'bun' ? ['run', serverPath] : denoArgs,
  };
}

function commandForRuntime(rt) {
  if (rt === 'node' || rt === 'bun' || rt === 'deno') return rt;
  throw new Error(`Unsupported runtime "${rt}". Use node, bun, or deno.`);
}

async function startIsolatedServer({
  cmd,
  args,
  port,
  pinCores,
  env = {},
  cwd = ROOT_DIR,
  collectOutput = false,
  isolateCgroup = false,
}) {
  const pinned = wrapWithTaskset(cmd, args, pinCores, { label: 'Server' });
  const scoped = isolateCgroup
    ? wrapWithSystemdUserScope(pinned.command, pinned.args, {
        scopeUnit: `nextrush-bench-${process.pid}-${Date.now()}`,
      })
    : { wrapped: false, scopeUnit: null, command: pinned.command, args: pinned.args };
  let stderr = '';
  let stdout = '';
  const child = spawnDetached(scoped.command, scoped.args, {
    cwd,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr?.on('data', (d) => {
    const s = d.toString();
    stderr = (collectOutput ? stderr + s : (stderr + s).slice(-32_768));
  });
  child.stdout?.on('data', (d) => {
    const s = d.toString();
    stdout = (collectOutput ? stdout + s : (stdout + s).slice(-16_384));
  });
  await raceReady({
    child,
    url: `http://${LISTEN_HOST}:${port}/`,
    timeoutMs: 12_000,
    pollIntervalMs: 80,
    getStderr: () => stderr,
  });
  return {
    child,
    scopeUnit: scoped.scopeUnit,
    cgroupWrapped: scoped.wrapped,
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

function buildScenarioUrl(scenario, port) {
  return `http://${LISTEN_HOST}:${port}${scenario.path}`;
}

async function runWrkLoad({ url, scenario, connections, threads, duration, clientPin, workDir, name = 'load' }) {
  const args = ['-t', String(Math.min(threads, connections)), '-c', String(connections), '-d', duration, '--latency'];
  if (scenario.method === 'POST' || scenario.body !== undefined || Object.keys(scenario.headers ?? {}).length > 0) {
    const scriptPath = join(workDir, `wrk-${name}.lua`);
    writeFileSync(scriptPath, buildWrkScript(scenario));
    args.push('-s', scriptPath);
  }
  args.push(url);
  const { command, args: cmdArgs } = wrapWithTaskset('wrk', args, clientPin, { label: 'Client' });
  const durSec = parseDuration(duration);
  const child = spawnDetached(command, cmdArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (d) => { stdout += d.toString(); });
  child.stderr?.on('data', (d) => { stderr += d.toString(); });
  const code = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      rejectExit(new Error(`wrk timed out after ${durSec + 20}s`));
    }, (durSec + 20) * 1000);
    child.once('exit', (c) => {
      clearTimeout(timer);
      resolveExit(c ?? 0);
    });
  });
  if (code !== 0) throw new Error(`wrk exited ${code}: ${stderr}`);
  return parseWrkOutput(stdout);
}

async function runOhaLoad({ url, scenario, connections, threads, duration, rate = null, sloMs = 5, clientPin }) {
  const args = buildOhaArgs({
    url,
    method: scenario.method,
    headers: scenario.headers ?? {},
    body: scenario.body,
    connections,
    threads,
    duration,
    rate,
  });
  if (!args.includes('--stats-success-breakdown')) {
    const outIdx = args.indexOf('--output-format');
    if (outIdx >= 0) args.splice(outIdx, 0, '--stats-success-breakdown');
    else args.push('--stats-success-breakdown');
  }
  const { command, args: cmdArgs } = wrapWithTaskset('oha', args, clientPin, { label: 'Client' });
  const durSec = parseDuration(duration);
  const child = spawnDetached(command, cmdArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (d) => { stdout += d.toString(); });
  child.stderr?.on('data', (d) => { stderr += d.toString(); });
  const code = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      rejectExit(new Error(`oha timed out after ${durSec + 20}s`));
    }, (durSec + 20) * 1000);
    child.once('exit', (c) => {
      clearTimeout(timer);
      resolveExit(c ?? 0);
    });
  });
  if (code !== 0) throw new Error(`oha exited ${code}: ${stderr}`);
  const parsed = parseOhaJson(stdout, { offeredRps: rate, sloMs });
  const pct = parsed.raw?.latencyPercentiles ?? {};
  const p95Ms = typeof pct.p95 === 'number' ? Math.round(pct.p95 * 100000) / 100 : null;
  return { ...parsed, p95Ms };
}

export function buildBunPass3Args(baseArgs, cpuDir, preloadPath) {
  const rest = baseArgs[0] === 'run' ? baseArgs.slice(1) : [...baseArgs];
  return [
    '--cpu-prof',
    '--cpu-prof-md',
    `--cpu-prof-dir=${cpuDir}`,
    ...(preloadPath ? ['--preload', preloadPath] : []),
    ...rest,
  ];
}

export function collectInterferencePeaks(wirePass, pmuPass) {
  const onlyFinite = (values) => values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const wrkIntf = wirePass?.interference?.wrk;
  const ohaIntf = wirePass?.interference?.oha;
  return {
    clientCpuPeaks: onlyFinite([
      wirePass?.wrk?.clientCpuPct,
      wirePass?.oha?.clientCpuPct,
      wrkIntf?.clientCpuPct,
      wrkIntf?.clientMaxSingleCpuPct,
      ohaIntf?.clientCpuPct,
      ohaIntf?.clientMaxSingleCpuPct,
      pmuPass?.clientCpuPct,
      pmuPass?.clientMaxSingleCpuPct,
    ]),
    clientSiblingNoisePeaks: onlyFinite([
      wirePass?.wrk?.clientSiblingNoisePct,
      wirePass?.oha?.clientSiblingNoisePct,
      wrkIntf?.clientSiblingNoisePct,
      wrkIntf?.clientSiblingPeakPct,
      ohaIntf?.clientSiblingNoisePct,
      ohaIntf?.clientSiblingPeakPct,
      pmuPass?.clientSiblingNoisePct,
      pmuPass?.clientSiblingPeakPct,
    ]),
    serverSiblingNoisePeaks: onlyFinite([
      wrkIntf?.serverSiblingNoisePct,
      wrkIntf?.serverSiblingPeakPct,
      ohaIntf?.serverSiblingNoisePct,
      ohaIntf?.serverSiblingPeakPct,
      pmuPass?.serverSiblingNoisePct,
      pmuPass?.serverSiblingPeakPct,
    ]),
  };
}

export function classifyWireClientSaturation({
  wrkClientCpuPct = null,
  wrkClientMaxSingleCpuPct = null,
  ohaClientCpuPct = null,
  ohaClientMaxSingleCpuPct = null,
} = {}) {
  const saturatedTools = [];
  const wrkPeak = Math.max(
    typeof wrkClientCpuPct === 'number' ? wrkClientCpuPct : -1,
    typeof wrkClientMaxSingleCpuPct === 'number' ? wrkClientMaxSingleCpuPct : -1
  );
  const ohaPeak = Math.max(
    typeof ohaClientCpuPct === 'number' ? ohaClientCpuPct : -1,
    typeof ohaClientMaxSingleCpuPct === 'number' ? ohaClientMaxSingleCpuPct : -1
  );
  if (wrkPeak >= MAX_CLIENT_CPU_BUSY_PCT) {
    saturatedTools.push(`wrk(${wrkPeak}%)`);
  }
  if (ohaPeak >= MAX_CLIENT_CPU_BUSY_PCT) {
    saturatedTools.push(`oha(${ohaPeak}%)`);
  }
  return {
    status: saturatedTools.length > 0 ? 'INVALID_CLIENT_SATURATED' : 'OK',
    saturatedTools,
  };
}

export function parseRateSweepFactors(raw) {
  if (!raw) return [];
  if (raw === true) return [0.25, 0.4, 0.55, 0.7, 0.85];
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 1);
}

export function resolvePass5Timings(diagDurationSec) {
  const safe = Number.isFinite(diagDurationSec) ? Math.round(diagDurationSec) : 15;
  const straceSec = Math.max(5, Math.min(safe, 15));
  const pidstatSamples = Math.max(4, Math.min(safe - 1, 14));
  return {
    straceWarmup: '3s',
    straceDuration: `${straceSec}s`,
    pidstatSamples,
    pidstatWrkDuration: `${pidstatSamples + 1}s`,
  };
}

async function runPass1Wire({ target, rt, scenario, connections, threads, warmup, duration, diagDuration = '15s', offeredRate, sloMs = 5, rateSweepFactors = [], pins, workDir }) {
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
  const winConfig = {
    clientCpus,
    clientSiblingCpus: pins.clientSiblingCpus ?? [],
    serverCpus: pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []),
    serverSiblingCpus: pins.serverSiblingCpus ?? [],
    osCpus: pins.osCpus ?? [],
  };
  const clkTck = clockTicksPerSecond().hz;
  const srv = await startIsolatedServer({
    cmd: commandForRuntime(rt),
    args: target.baseArgs,
    port,
    pinCores: pins.serverPin,
  });

  try {
    if (parseDuration(warmup) > 0) {
      if (hasBinary('wrk')) {
        await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p1-warmup' });
      } else if (hasOha()) {
        await runOhaLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin });
      }
      await SLEEP(300);
    }

    let wrkRes = null;
    let wrkIntf = null;
    if (hasBinary('wrk')) {
      const win = clientCpus.length > 0 ? startInterferenceWindow(winConfig) : null;
      wrkRes = await runWrkLoad({ url, scenario, connections, threads, duration, clientPin: pins.clientPin, workDir, name: 'p1-wrk' });
      wrkIntf = win?.stop() ?? null;
      await SLEEP(300);
    }

    let ohaRes = null;
    let ohaIntf = null;
    let serverCpuUsPerReq = null;
    const rateSweep = [];
    if (hasOha()) {
      const targetRate = offeredRate || (wrkRes?.rps ? Math.max(1000, Math.round(wrkRes.rps * 0.55)) : null);
      const t0 = readProcCpuTicks(srv.child.pid);
      const win = clientCpus.length > 0 ? startInterferenceWindow(winConfig) : null;
      ohaRes = await runOhaLoad({ url, scenario, connections, threads, duration, rate: targetRate, sloMs, clientPin: pins.clientPin });
      ohaIntf = win?.stop() ?? null;
      const t1 = readProcCpuTicks(srv.child.pid);
      if (t0 !== null && t1 !== null && ohaRes.requests > 0) {
        const cpuSec = (t1 - t0) / clkTck;
        serverCpuUsPerReq = Math.round(((cpuSec * 1e6) / ohaRes.requests) * 100) / 100;
      }
      ohaRes.offeredRate = targetRate;

      if (rateSweepFactors.length > 0 && wrkRes?.rps) {
        const sweepPlan = planRefinedRateSweep({ peakRps: wrkRes.rps, coarseFactors: rateSweepFactors });
        const runSweepPoint = async (sweepRate, factor, reusedPrimary = false) => {
          if (reusedPrimary) {
            return {
              factor,
              offeredRate: targetRate,
              rps: Math.round(ohaRes.rps),
              goodputRps: ohaRes.rates?.goodputRps?.value ?? null,
              goodputStatus: ohaRes.rates?.goodputRps?.status ?? 'unavailable',
              p50: ohaRes.latency?.p50 ?? null,
              p95Ms: ohaRes.p95Ms,
              p99: ohaRes.latency?.p99 ?? null,
              p999: ohaRes.latency?.p999 ?? null,
              nonOk: ohaRes.errors?.nonOk ?? 0,
              errorsTotal: ohaRes.errors?.total ?? 0,
              saturated: Boolean(ohaIntf?.saturated),
              clientCpuPct: ohaIntf?.clientCpuPct ?? null,
              clientSiblingNoisePct: ohaIntf?.clientSiblingNoisePct ?? null,
              serverCpuPct: ohaIntf?.serverCpuPct ?? null,
              reusedPrimary: true,
              phase: 'coarse',
            };
          }
          await SLEEP(250);
          const sWin = clientCpus.length > 0 ? startInterferenceWindow(winConfig) : null;
          const sRes = await runOhaLoad({ url, scenario, connections, threads, duration: diagDuration, rate: sweepRate, sloMs, clientPin: pins.clientPin });
          const sIntf = sWin?.stop() ?? null;
          return {
            factor,
            offeredRate: sweepRate,
            rps: Math.round(sRes.rps),
            goodputRps: sRes.rates?.goodputRps?.value ?? null,
            goodputStatus: sRes.rates?.goodputRps?.status ?? 'unavailable',
            p50: sRes.latency?.p50 ?? null,
            p95Ms: sRes.p95Ms,
            p99: sRes.latency?.p99 ?? null,
            p999: sRes.latency?.p999 ?? null,
            nonOk: sRes.errors?.nonOk ?? 0,
            errorsTotal: sRes.errors?.total ?? 0,
            saturated: Boolean(sIntf?.saturated),
            clientCpuPct: sIntf?.clientCpuPct ?? null,
            clientSiblingNoisePct: sIntf?.clientSiblingNoisePct ?? null,
            serverCpuPct: sIntf?.serverCpuPct ?? null,
            reusedPrimary: false,
            phase: 'coarse',
          };
        };

        for (const sweepRate of sweepPlan.coarseRates) {
          const factor = Math.round((sweepRate / wrkRes.rps) * 100) / 100;
          rateSweep.push(await runSweepPoint(sweepRate, factor, Math.abs(sweepRate - (targetRate ?? 0)) <= 1));
        }
        rateSweep.sort((a, b) => a.offeredRate - b.offeredRate);

        const passesSlo = (pt) => {
          if (typeof pt.p95Ms !== 'number' || !Number.isFinite(pt.p95Ms)) return false;
          if (pt.goodputStatus !== 'measured') return false;
          if (typeof pt.goodputRps !== 'number' || !Number.isFinite(pt.goodputRps)) return false;
          if ((pt.offeredRate ?? 0) > 0 && pt.goodputRps <= 0) return false;
          if ((pt.nonOk ?? 0) > 0 || (pt.errorsTotal ?? 0) > 0) return false;
          if (pt.saturated === true) return false;
          return pt.p95Ms <= sloMs;
        };
        let highestPass = null;
        let lowestFail = null;
        for (const pt of rateSweep) {
          if (passesSlo(pt)) highestPass = pt;
          else if (lowestFail === null) lowestFail = pt;
        }
        if (highestPass && lowestFail) {
          const midRate = refineKneeMidpoint({
            highestPassingRps: highestPass.offeredRate,
            lowestFailingRps: lowestFail.offeredRate,
          });
          if (midRate !== null) {
            const midPt = await runSweepPoint(midRate, Math.round((midRate / wrkRes.rps) * 100) / 100, false);
            midPt.phase = 'midpoint_refinement';
            rateSweep.push(midPt);
            rateSweep.sort((a, b) => a.offeredRate - b.offeredRate);
          }
        }
      }
    }

    const wrkClientCpu = wrkIntf?.clientCpuPct ?? null;
    const ohaClientCpu = ohaIntf?.clientCpuPct ?? null;
    const wrkSiblingNoise = wrkIntf?.clientSiblingNoisePct ?? null;
    const ohaSiblingNoise = ohaIntf?.clientSiblingNoisePct ?? null;
    const saturation = classifyWireClientSaturation({
      wrkClientCpuPct: wrkClientCpu,
      wrkClientMaxSingleCpuPct: wrkIntf?.clientMaxSingleCpuPct ?? null,
      ohaClientCpuPct: ohaClientCpu,
      ohaClientMaxSingleCpuPct: ohaIntf?.clientMaxSingleCpuPct ?? null,
    });
    const hostNoisy = Boolean(wrkIntf?.noisy || ohaIntf?.noisy);

    return {
      status: saturation.status === 'OK' && hostNoisy ? 'HOST_INTERFERENCE_DETECTED' : saturation.status,
      saturatedTools: saturation.saturatedTools,
      interference: {
        clientSiblingNoisePct: [wrkSiblingNoise, ohaSiblingNoise].filter((v) => typeof v === 'number').reduce((m, v) => Math.max(m, v), null),
        wrk: wrkIntf,
        oha: ohaIntf,
      },
      wrk: wrkRes ? { rps: wrkRes.rps, requests: wrkRes.requests, latency: wrkRes.latency, errors: wrkRes.errors, clientCpuPct: wrkClientCpu, clientSiblingNoisePct: wrkSiblingNoise } : null,
      oha: ohaRes
        ? {
            rps: ohaRes.rps,
            offeredRate: ohaRes.offeredRate,
            requests: ohaRes.requests,
            okRequests: ohaRes.okRequests,
            latency: ohaRes.latency,
            actualObservedLatency: ohaRes.actualObservedLatency ?? null,
            scheduledStartToCompletionLatency: ohaRes.scheduledStartToCompletionLatency ?? null,
            rates: ohaRes.rates ?? null,
            successHistogram: ohaRes.successHistogram ?? null,
            distributionIntegrity: ohaRes.distributionIntegrity ?? null,
            quantileEligibility: evaluateQuantileEligibility({
              okRequests: ohaRes.okRequests ?? ohaRes.requests ?? 0,
              driver: 'oha',
              trialCount: 1,
            }),
            p95Ms: ohaRes.p95Ms,
            errors: ohaRes.errors,
            statusCodes: ohaRes.statusCodes,
            clientCpuPct: ohaClientCpu,
            clientSiblingNoisePct: ohaSiblingNoise,
          }
        : null,
      rateSweep,
      serverCpuUsPerReq,
    };
  } finally {
    await killProcessGroup(srv.child, 800);
  }
}

function readSysctlFile(path) {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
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

async function runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents, tag, rate = null }) {
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
  const srv = await startIsolatedServer({ cmd: commandForRuntime(rt), args: target.baseArgs, port, pinCores: pins.serverPin });

  try {
    if (hasBinary('wrk')) {
      await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: `${tag}-warmup` });
    }
    let perfStderr = '';
    const perfChild = spawnDetached('perf', ['stat', '-p', String(srv.child.pid), '-x', ',', '-e', perfEvents], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    perfChild.stderr?.on('data', (d) => { perfStderr += d.toString(); });
    await SLEEP(200);

    const win = clientCpus.length > 0 ? startInterferenceWindow({
      clientCpus,
      clientSiblingCpus: pins.clientSiblingCpus ?? [],
      serverCpus: pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []),
      serverSiblingCpus: pins.serverSiblingCpus ?? [],
      osCpus: pins.osCpus ?? [],
    }) : null;
    let loadStats;
    if (hasOha()) {
      loadStats = await runOhaLoad({ url, scenario, connections, threads, duration: diagDuration, rate, clientPin: pins.clientPin });
    } else {
      loadStats = await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: `${tag}-wrk` });
    }
    const interference = win?.stop() ?? null;

    await new Promise((resolveStop) => {
      const t = setTimeout(() => { try { perfChild.kill('SIGKILL'); } catch {} resolveStop(); }, 1500);
      perfChild.once('exit', () => { clearTimeout(t); resolveStop(); });
      try { perfChild.kill('SIGINT'); } catch { clearTimeout(t); resolveStop(); }
    });

    if (/perf_event_paranoid|Permission/i.test(perfStderr)) {
      return { status: 'BLOCKED', reason: perfStderr.trim() };
    }
    const parsed = parsePerfStatCsv(perfStderr, loadStats.requests || 0);
    return {
      status: 'OK',
      ...parsed,
      requestsSampled: loadStats.requests || 0,
      clientCpuPct: interference?.clientCpuPct ?? null,
      clientSiblingNoisePct: interference?.clientSiblingNoisePct ?? null,
      serverCpuPct: interference?.serverCpuPct ?? null,
      serverSiblingNoisePct: interference?.serverSiblingNoisePct ?? null,
    };
  } finally {
    await killProcessGroup(srv.child, 800);
  }
}

async function runPass2Pmu({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, extendedPmu = false, enableTma = false, frontendPmu = false, offeredRate = null }) {
  if (!hasPerf()) return { status: 'UNAVAILABLE', reason: 'perf binary not available on this platform' };
  const base = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: CORE_PERF_EVENTS, tag: 'p2-core', rate: offeredRate });
  if (base.status !== 'OK') return base;
  let overallMinMux = base.minMuxPct;
  const mergeMux = (val) => {
    if (typeof val === 'number') overallMinMux = overallMinMux === null ? val : Math.min(overallMinMux, val);
  };
  if (extendedPmu) {
    const cacheA = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: CACHE_PART_A_EVENTS, tag: 'p2-cache-a', rate: offeredRate });
    const cacheB = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: CACHE_PART_B_EVENTS, tag: 'p2-cache-b', rate: offeredRate });
    if (cacheA.status === 'OK') {
      base.cacheReferences = cacheA.cacheReferences;
      base.cacheMisses = cacheA.cacheMisses;
      base.cacheMissPct = cacheA.cacheMissPct;
      base.llcLoadMisses = cacheA.llcLoadMisses;
      base.llcLoadMissesPerReq = cacheA.llcLoadMissesPerReq;
      mergeMux(cacheA.minMuxPct);
    }
    if (cacheB.status === 'OK') {
      base.l1dLoadMisses = cacheB.l1dLoadMisses;
      base.l1iLoadMisses = cacheB.l1iLoadMisses;
      base.dtlbLoadMisses = cacheB.dtlbLoadMisses;
      base.l1dLoadMissesPerReq = cacheB.l1dLoadMissesPerReq;
      base.l1iLoadMissesPerReq = cacheB.l1iLoadMissesPerReq;
      base.dtlbLoadMissesPerReq = cacheB.dtlbLoadMissesPerReq;
      mergeMux(cacheB.minMuxPct);
    }
    const cacheMuxValidity = {
      partA: cacheA.status === 'OK' ? evaluateEventMuxValidity(cacheA, 'CACHE_SPLIT_A') : null,
      partB: cacheB.status === 'OK' ? evaluateEventMuxValidity(cacheB, 'CACHE_SPLIT_B') : null,
    };
    base.cacheMuxValidity = cacheMuxValidity;
    const cacheMuxes = [cacheA.status === 'OK' ? cacheA.minMuxPct : null, cacheB.status === 'OK' ? cacheB.minMuxPct : null].filter((v) => typeof v === 'number');
    if (cacheMuxes.length > 0) base.cacheMinMuxPct = Math.min(...cacheMuxes);
  }
  if (enableTma) {
    const tmaA = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: TMA_L1_PART_A_EVENTS, tag: 'p2-tma-a', rate: offeredRate });
    const tmaB = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: TMA_L1_PART_B_EVENTS, tag: 'p2-tma-b', rate: offeredRate });
    base.tmaMuxValidity = {
      partA: tmaA.status === 'OK' ? evaluateEventMuxValidity(tmaA, 'TMA_L1_SPLIT_A') : null,
      partB: tmaB.status === 'OK' ? evaluateEventMuxValidity(tmaB, 'TMA_L1_SPLIT_B') : null,
    };
    if (tmaA.status === 'OK' && tmaB.status === 'OK') {
      base.tma = computeTmaL1FromParts(tmaA, tmaB);
      base.tmaStatus = base.tma ? 'OK' : 'PARTIAL';
      mergeMux(tmaA.minMuxPct);
      mergeMux(tmaB.minMuxPct);
    } else {
      base.tma = null;
      base.tmaStatus = tmaA.status !== 'OK' ? tmaA.status : tmaB.status;
    }
  }
  if (frontendPmu) {
    const feA = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: FRONTEND_PART_A_EVENTS, tag: 'p2-fe-a', rate: offeredRate });
    const feB = await runPerfStatSubpass({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, workDir, perfEvents: FRONTEND_PART_B_EVENTS, tag: 'p2-fe-b', rate: offeredRate });
    base.frontendStatus = feA.status === 'OK' && feB.status === 'OK' ? 'OK' : feA.status !== 'OK' ? feA.status : feB.status;
    base.frontendMuxValidity = {
      partA: feA.status === 'OK' ? evaluateEventMuxValidity(feA, 'FRONTEND_SPLIT_A') : null,
      partB: feB.status === 'OK' ? evaluateEventMuxValidity(feB, 'FRONTEND_SPLIT_B') : null,
    };
    const feMuxes = [];
    const feCounters = {};
    if (feA.status === 'OK') {
      Object.assign(feCounters, feA.muxByEvent);
      if (typeof feA.minMuxPct === 'number') { feMuxes.push(feA.minMuxPct); mergeMux(feA.minMuxPct); }
    }
    if (feB.status === 'OK') {
      Object.assign(feCounters, feB.muxByEvent);
      if (typeof feB.minMuxPct === 'number') { feMuxes.push(feB.minMuxPct); mergeMux(feB.minMuxPct); }
    }
    if (feMuxes.length > 0) base.frontendMinMuxPct = Math.min(...feMuxes);
    if (Object.keys(feCounters).length > 0) base.frontendCounters = feCounters;
  }
  base.minMuxPct = overallMinMux;
  base.muxValidity = {
    core: evaluateEventMuxValidity(base, 'CORE'),
    ...(base.cacheMuxValidity ? { cache: base.cacheMuxValidity } : {}),
    ...(base.tmaMuxValidity ? { tma: base.tmaMuxValidity } : {}),
    ...(base.frontendMuxValidity ? { frontend: base.frontendMuxValidity } : {}),
  };
  const anyGroupInvalid = [
    base.muxValidity.core,
    base.muxValidity.cache?.partA,
    base.muxValidity.cache?.partB,
    base.muxValidity.tma?.partA,
    base.muxValidity.tma?.partB,
    base.muxValidity.frontend?.partA,
    base.muxValidity.frontend?.partB,
  ].some((g) => g && g.valid !== true);
  base.hasMuxWarning = anyGroupInvalid;
  return base;
}

async function runNodeJitFlameSubpass({ target, scenario, connections, threads, warmup, diagDuration, pins, cpuDir, workDir, perfCapabilities = null }) {
  if (!hasPerf() || !hasBinary('inferno-collapse-perf')) {
    return { status: 'UNAVAILABLE', reason: 'perf or inferno-collapse-perf missing' };
  }
  const cap = perfCapabilities ?? probePerfCapabilities();
  if (!cap.perfRecord?.available) {
    return {
      status: 'BLOCKED',
      reason: cap.perfRecord?.reason ?? 'perf record capability probe failed',
    };
  }
  const jitDir = join(cpuDir, 'jit');
  mkdirSync(jitDir, { recursive: true });
  const rawData = join(jitDir, 'perf-raw.data');
  const jitData = join(jitDir, 'perf-jit.data');
  const foldedPath = join(cpuDir, 'perf-jit.folded');
  const svgPath = join(cpuDir, 'perf-jit.svg');
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const nodeArgs = [
    '--perf-prof',
    '--perf-prof-unwinding-info',
    '--interpreted-frames-native-stack',
    `--perf-prof-path=${jitDir}`,
    ...target.baseArgs,
  ];
  const perfArgs = ['record', '-k', '1', '-e', 'cycles:u', '-F', '999', '-g', '-o', rawData, '--', 'node', ...nodeArgs];
  let srv;
  try {
    srv = await startIsolatedServer({ cmd: 'perf', args: perfArgs, port, pinCores: pins.serverPin });
  } catch (err) {
    return { status: 'BLOCKED', reason: err.message };
  }
  try {
    if (hasBinary('wrk')) {
      await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p3-jit-warm' });
      await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-jit-run' });
    } else if (hasOha()) {
      await runOhaLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin });
    }
  } finally {
    try { process.kill(srv.child.pid, 'SIGINT'); } catch {}
    await SLEEP(500);
    await killProcessGroup(srv.child, 1500);
  }
  if (!existsSync(rawData)) {
    return { status: 'FAILED', reason: 'perf-raw.data not created' };
  }
  const inj = spawnSync('perf', ['inject', '--jit', '-i', rawData, '-o', jitData], { cwd: jitDir, encoding: 'utf8', timeout: 60_000 });
  if (inj.status !== 0 || !existsSync(jitData)) {
    return { status: 'FAILED', reason: (inj.stderr || inj.stdout || 'perf inject --jit failed').trim() };
  }
  const scr = spawnSync('perf', ['script', '-i', jitData], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 60_000 });
  if (scr.status !== 0 || !scr.stdout.trim()) {
    return { status: 'FAILED', reason: (scr.stderr || 'perf script produced no samples').trim() };
  }
  const col = spawnSync('inferno-collapse-perf', [], { input: scr.stdout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
  if (col.status !== 0 || !col.stdout.trim()) {
    return { status: 'FAILED', reason: (col.stderr || 'inferno-collapse-perf failed').trim() };
  }
  writeFileSync(foldedPath, col.stdout, 'utf8');
  let svgFile = null;
  if (hasBinary('inferno-flamegraph')) {
    const fg = spawnSync('inferno-flamegraph', ['--title', `NextRush ${scenario.id} (native+JIT)`], {
      input: col.stdout,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30_000,
    });
    if (fg.status === 0 && fg.stdout.trim()) {
      writeFileSync(svgPath, fg.stdout, 'utf8');
      svgFile = svgPath;
    }
  }
  try { rmSync(rawData, { force: true }); } catch {}
  return {
    status: 'OK',
    dataPath: jitData,
    foldedPath,
    svgPath: svgFile,
    hotspots: parseFoldedStacks(col.stdout, 20),
  };
}

async function runPass3Cpu({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, outDir, workDir, enableNative, enableJitFlame = false, perfCapabilities = null }) {
  const cpuDir = join(outDir, 'cpu');
  mkdirSync(cpuDir, { recursive: true });
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  let hotspots = [];
  let artifacts = [];
  let deopts = null;

  if (rt === 'node') {
    let flamePreload = null;
    try {
      flamePreload = createRequire(import.meta.url).resolve('@platformatic/flame/preload.js');
    } catch {}
    const profArgs = flamePreload
      ? null
      : ['--cpu-prof', `--cpu-prof-dir=${cpuDir}`, '--trace-deopt', ...target.baseArgs];

    if (flamePreload) {
      const fArgs = [...target.baseArgs.slice(0, -1), '-r', flamePreload, target.baseArgs[target.baseArgs.length - 1]];
      const srv = await startIsolatedServer({
        cmd: 'node',
        args: fArgs,
        port,
        pinCores: pins.serverPin,
        cwd: cpuDir,
        env: { FLAME_AUTO_START: 'false', FLAME_MD_FORMAT: 'detailed' },
        collectOutput: true,
      });
      try {
        if (hasBinary('wrk')) {
          await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p3-warmup' });
        }
        process.kill(srv.child.pid, 'SIGUSR2');
        await SLEEP(150);
        await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-flame' });
        process.kill(srv.child.pid, 'SIGUSR2');
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          const pb = readdirSync(cpuDir).find((f) => f.startsWith('cpu-') && f.endsWith('.pb'));
          if (pb) {
            await SLEEP(250);
            break;
          }
          await SLEEP(100);
        }
      } finally {
        await killProcessGroup(srv.child, 800);
      }
      const filesBeforeMd = readdirSync(cpuDir).sort();
      const pbFile = filesBeforeMd.find((f) => f.startsWith('cpu-') && f.endsWith('.pb'));
      if (pbFile) {
        try {
          const { generateMarkdown } = createRequire(import.meta.url)('@platformatic/flame');
          const pbFull = join(cpuDir, pbFile);
          await generateMarkdown(pbFull, pbFull.replace(/\.pb$/, '.md'), { format: 'detailed' });
          await generateMarkdown(pbFull, pbFull.replace(/\.pb$/, '.summary.md'), { format: 'summary' });
        } catch {}
      }
      const files = readdirSync(cpuDir).sort();
      artifacts = files.map((f) => join(cpuDir, f));
      const mdFile =
        files.find((f) => f.startsWith('cpu-') && f.endsWith('.summary.md')) ||
        files.find((f) => f.startsWith('cpu-') && f.endsWith('.md')) ||
        files.find((f) => f.endsWith('.md'));
      if (mdFile) {
        hotspots = parseCpuProfileMarkdown(readFileSync(join(cpuDir, mdFile), 'utf8'));
      }
    } else if (profArgs) {
      const srv = await startIsolatedServer({ cmd: 'node', args: profArgs, port, pinCores: pins.serverPin, collectOutput: true });
      try {
        await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-cpuprof' });
        deopts = parseDeoptLog(srv.getStdout());
      } finally {
        await killProcessGroup(srv.child, 800);
      }
      const profFile = readdirSync(cpuDir).find((f) => f.endsWith('.cpuprofile'));
      if (profFile) {
        const full = join(cpuDir, profFile);
        artifacts.push(full);
        hotspots = summarizeV8CpuProfileJson(JSON.parse(readFileSync(full, 'utf8')));
      }
    }

    const deoptSrv = await startIsolatedServer({
      cmd: 'node',
      args: ['--trace-deopt', ...target.baseArgs],
      port,
      pinCores: pins.serverPin,
      collectOutput: true,
    });
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: '4s', clientPin: pins.clientPin, workDir, name: 'p3-deopt' });
      deopts = parseDeoptLog(deoptSrv.getStdout() + '\n' + deoptSrv.getStderr());
    } finally {
      await killProcessGroup(deoptSrv.child, 600);
    }
  } else if (rt === 'bun') {
    const bunPreload = join(workDir, 'bun-prof-exit.js');
    writeFileSync(bunPreload, "process.on('SIGINT', () => process.exit(0));\nprocess.on('SIGTERM', () => process.exit(0));\n");
    const srv = await startIsolatedServer({
      cmd: 'bun',
      args: buildBunPass3Args(target.baseArgs, cpuDir, bunPreload),
      port,
      pinCores: pins.serverPin,
      collectOutput: true,
    });
    try {
      if (hasBinary('wrk')) {
        await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p3-warmup' });
      }
      await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-bunprof' });
    } finally {
      await new Promise((resolveBun) => {
        const t = setTimeout(resolveBun, 4500);
        srv.child.once('exit', () => {
          clearTimeout(t);
          resolveBun();
        });
        try {
          process.kill(srv.child.pid, 'SIGINT');
        } catch {
          clearTimeout(t);
          resolveBun();
        }
      });
      await SLEEP(200);
      await killProcessGroup(srv.child, 600);
    }
    const files = readdirSync(cpuDir).sort();
    artifacts = files.map((f) => join(cpuDir, f));
    const mdFile = files.find((f) => f.endsWith('.md'));
    if (mdFile) {
      hotspots = parseCpuProfileMarkdown(readFileSync(join(cpuDir, mdFile), 'utf8'));
    }
  } else {
    const srv = await startIsolatedServer({
      cmd: 'deno',
      args: ['run', '--allow-all', '--quiet', `--v8-flags=--cpu-prof,--cpu-prof-dir=${cpuDir}`, target.file],
      port,
      pinCores: pins.serverPin,
    });
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-denoprof' });
    } finally {
      await killProcessGroup(srv.child, 800);
    }
    const profFile = readdirSync(cpuDir).find((f) => f.endsWith('.cpuprofile'));
    if (profFile) {
      artifacts.push(join(cpuDir, profFile));
      hotspots = summarizeV8CpuProfileJson(JSON.parse(readFileSync(join(cpuDir, profFile), 'utf8')));
    }
  }

  let nativeArtifact = null;
  if (enableNative && hasBinary('samply')) {
    const samplyOut = join(cpuDir, 'samply-profile.json.gz');
    const srv = await startIsolatedServer({
      cmd: 'samply',
      args: ['record', '--save-only', '-o', samplyOut, '--', commandForRuntime(rt), ...target.baseArgs],
      port,
      pinCores: pins.serverPin,
    });
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: '5s', clientPin: pins.clientPin, workDir, name: 'p3-samply' });
    } finally {
      await killProcessGroup(srv.child, 1200);
    }
    if (existsSync(samplyOut)) nativeArtifact = samplyOut;
  }

  let jitFlame = null;
  if (enableJitFlame && rt === 'node') {
    jitFlame = await runNodeJitFlameSubpass({
      target,
      scenario,
      connections,
      threads,
      warmup,
      diagDuration,
      pins,
      cpuDir,
      workDir,
      perfCapabilities,
    });
    if (jitFlame.foldedPath) artifacts.push(jitFlame.foldedPath);
    if (jitFlame.svgPath) artifacts.push(jitFlame.svgPath);
  }

  return {
    status: hotspots.length > 0 ? 'OK' : 'PARTIAL',
    hotspots: hotspots.slice(0, 20),
    deopts,
    artifacts,
    nativeArtifact,
    jitFlame,
  };
}

async function runPass4Mem({
  target,
  rt,
  scenario,
  connections,
  threads,
  warmup,
  diagDuration,
  soakDuration = null,
  memIntervalMs = 1000,
  enableHeaptrack = false,
  baselineWrkRps = null,
  pins,
  outDir,
  workDir,
}) {
  const memDir = join(outDir, 'mem');
  mkdirSync(memDir, { recursive: true });
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const eluOut = join(memDir, 'elu.json');
  const runtimeMemOut = join(memDir, 'runtime-mem.json');
  const preloadPath = join(workDir, `mem-preload-${rt}.mjs`);
  const effectiveDuration = soakDuration || diagDuration;
  let args = [...target.baseArgs];
  let env = {};

  if (rt === 'node') {
    writeFileSync(preloadPath, NodeMemoryProvider.generatePreloadScript({ sampleIntervalMs: memIntervalMs }));
    args = ['--trace-gc', '--trace-gc-nvp', '--import', preloadPath, ...target.baseArgs];
    env = { NR_XRAY_ELU_OUT: eluOut, NR_XRAY_MEM_OUT: runtimeMemOut };
  } else if (rt === 'bun') {
    writeFileSync(preloadPath, BunMemoryProvider.generatePreloadScript({ sampleIntervalMs: memIntervalMs }));
    const rest = target.baseArgs[0] === 'run' ? target.baseArgs.slice(1) : [...target.baseArgs];
    args = ['--heap-prof-md', `--heap-prof-dir=${memDir}`, '--preload', preloadPath, ...rest];
    env = { NR_XRAY_ELU_OUT: eluOut, NR_XRAY_MEM_OUT: runtimeMemOut };
  }

  const srv = await startIsolatedServer({
    cmd: commandForRuntime(rt),
    args,
    port,
    pinCores: pins.serverPin,
    env,
    collectOutput: true,
    isolateCgroup: true,
  });

  let wrkStats = null;
  let cgroupV2 = { available: false, cgroupDir: null };
  let cgroupV2Start = null;
  let cgroupV2Delta = null;
  let ancestorCpuMax = [];
  let cgroupMembership = null;
  let sampler = null;
  try {
    if (hasBinary('wrk')) {
      await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p4-warmup' });
    }
    const parentCgroupDir = resolveProcessCgroupV2Dir(process.pid);
    const cgroupDir = resolveProcessCgroupV2Dir(srv.child.pid);
    cgroupMembership = verifyCgroupMembership({
      serverCgroupDir: cgroupDir,
      clientCgroupDir: parentCgroupDir,
      parentCgroupDir,
      expectedScopeUnit: srv.scopeUnit,
    });
    if (cgroupDir && cgroupMembership.isolated) {
      cgroupV2Start = readCgroupV2Metrics(cgroupDir);
      ancestorCpuMax = readAncestorCpuMax(cgroupDir);
    }
    const smapsBefore = readSmapsFile(srv.child.pid);
    const gcStdoutStartOffset = srv.getStdout().length;
    const gcStderrStartOffset = srv.getStderr().length;
    sampler = startMetricsSampling(srv.child.pid, memIntervalMs);
    await sampler.sampleOnce();
    const loadStartMs = Date.now();
    wrkStats = await runWrkLoad({ url, scenario, connections, threads, duration: effectiveDuration, clientPin: pins.clientPin, workDir, name: 'p4-mem' });
    await sampler.sampleOnce();
    const loadDurSec = Math.max(0.1, (Date.now() - loadStartMs) / 1000);
    const gcStdoutSteady = srv.getStdout().slice(gcStdoutStartOffset);
    const gcStderrSteady = srv.getStderr().slice(gcStderrStartOffset);
    const smapsAfter = readSmapsFile(srv.child.pid);
    if (cgroupDir && cgroupMembership.isolated) {
      cgroupV2 = readCgroupV2Metrics(cgroupDir);
      cgroupV2Delta = computeCgroupV2Delta(cgroupV2Start, cgroupV2);
    } else {
      cgroupV2 = {
        available: false,
        cgroupDir,
        reason: cgroupMembership.reason ?? 'not_isolated',
      };
    }
    const rawSamples = sampler.stop();
    const samplerMeta = sampler.getMeta();

    let eventLoop = null;
    let runtimeMemory = null;
    try {
      process.kill(srv.child.pid, 'SIGTERM');
      await SLEEP(400);
      if (existsSync(eluOut)) eventLoop = JSON.parse(readFileSync(eluOut, 'utf8'));
      if (existsSync(runtimeMemOut)) runtimeMemory = JSON.parse(readFileSync(runtimeMemOut, 'utf8'));
    } catch {}

    const baseTs = rawSamples[0]?.timestamp ?? loadStartMs;
    const timeSeries = rawSamples
      .filter((s) => typeof s.rss === 'number' && Number.isFinite(s.rss))
      .map((s) => ({
        elapsedSec: Math.round(((s.timestamp - baseTs) / 1000) * 100) / 100,
        rssKb: Math.round(s.rss / 1024),
        pssKb: s.pssBytes !== null ? Math.round(s.pssBytes / 1024) : null,
        ussKb: s.ussBytes !== null ? Math.round(s.ussBytes / 1024) : null,
      }));
    const vmHwmKb = samplerMeta.vmHwmBytes !== null ? Math.round(samplerMeta.vmHwmBytes / 1024) : null;
    const soak = analyzeSoakMemorySeries(timeSeries, {
      vmHwmKb,
      requestCount: wrkStats?.requests ?? 0,
      durationSec: loadDurSec,
    });
    const observerOverhead = computeObserverOverhead({
      baselineRps: baselineWrkRps,
      observedRps: wrkStats?.rps ?? null,
    });
    const gc =
      rt === 'node'
        ? {
            ...parseTraceGcOutput(gcStdoutSteady + '\n' + gcStderrSteady, wrkStats?.requests ?? 0),
            phaseScope: 'steady_state_only',
          }
        : { status: METRIC_STATUS.UNSUPPORTED, reason: `GC stream unsupported on ${rt}`, totalEvents: null };
    const heapFiles = readdirSync(memDir)
      .filter((f) => f.endsWith('.md') || f.endsWith('.heapprofile'))
      .map((f) => join(memDir, f));

    let heaptrackArtifact = null;
    if (enableHeaptrack && hasBinary('heaptrack')) {
      const htPort = await getFreePort(LISTEN_HOST);
      const htUrl = buildScenarioUrl(scenario, htPort);
      const htBase = join(memDir, 'heaptrack-out');
      const htSrv = await startIsolatedServer({
        cmd: 'heaptrack',
        args: ['-o', htBase, commandForRuntime(rt), ...target.baseArgs],
        port: htPort,
        pinCores: pins.serverPin,
      });
      try {
        await runWrkLoad({ url: htUrl, scenario, connections, threads, duration: '5s', clientPin: pins.clientPin, workDir, name: 'p4-heaptrack' });
      } finally {
        try { process.kill(htSrv.child.pid, 'SIGTERM'); await SLEEP(400); } catch {}
        await killProcessGroup(htSrv.child, 1000);
      }
      const htFile = readdirSync(memDir).find((f) => f.startsWith('heaptrack-out'));
      if (htFile) heaptrackArtifact = join(memDir, htFile);
    }

    return {
      status: samplerMeta.pidReused ? 'INVALID_PID_REUSED' : 'OK',
      gc,
      eventLoop,
      smapsBefore,
      smapsAfter,
      vmHwmKb,
      vmHwmLimitations: VM_HWM_LIMITATIONS,
      cgroupV2,
      cgroupV2Delta,
      ancestorCpuMax,
      cgroupMembership,
      runtimeMemory,
      timeSeries,
      soak,
      observerOverhead,
      samplerMeta,
      requestsSampled: wrkStats?.requests ?? 0,
      observedRps: wrkStats?.rps ?? null,
      heapFiles,
      heaptrackArtifact,
    };
  } finally {
    sampler?.stop();
    await killProcessGroup(srv.child, 800);
  }
}

async function runPass5Os({ target, rt, scenario, connections, threads, diagDuration, pins, outDir, workDir }) {
  const osDir = join(outDir, 'os');
  mkdirSync(osDir, { recursive: true });
  const result = { status: 'OK', strace: null, pidstat: null, hyperfine: null };
  const timings = resolvePass5Timings(parseDuration(diagDuration));

  if (hasBinary('strace')) {
    const port = await getFreePort(LISTEN_HOST);
    const url = buildScenarioUrl(scenario, port);
    const straceOut = join(osDir, 'strace.txt');
    const srv = await startIsolatedServer({
      cmd: 'strace',
      args: ['-f', '-c', '-o', straceOut, commandForRuntime(rt), ...target.baseArgs],
      port,
      pinCores: pins.serverPin,
    });
    let loadStats = null;
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: timings.straceWarmup, clientPin: pins.clientPin, workDir, name: 'p5-warm' });
      loadStats = await runWrkLoad({ url, scenario, connections, threads, duration: timings.straceDuration, clientPin: pins.clientPin, workDir, name: 'p5-strace' });
    } finally {
      try { process.kill(srv.child.pid, 'SIGTERM'); await SLEEP(400); } catch {}
      await killProcessGroup(srv.child, 800);
    }
    if (existsSync(straceOut)) {
      result.strace = parseStraceSummary(readFileSync(straceOut, 'utf8'), loadStats?.requests || 0);
    }
  }

  if (hasBinary('pidstat')) {
    const port = await getFreePort(LISTEN_HOST);
    const url = buildScenarioUrl(scenario, port);
    const srv = await startIsolatedServer({ cmd: commandForRuntime(rt), args: target.baseArgs, port, pinCores: pins.serverPin });
    try {
      const pidChild = spawnDetached('pidstat', ['-w', '-p', String(srv.child.pid), '1', String(timings.pidstatSamples)], { stdio: ['ignore', 'pipe', 'ignore'] });
      let pidOut = '';
      pidChild.stdout?.on('data', (d) => { pidOut += d.toString(); });
      await runWrkLoad({ url, scenario, connections, threads, duration: timings.pidstatWrkDuration, clientPin: pins.clientPin, workDir, name: 'p5-pidstat' });
      await new Promise((r) => {
        const t = setTimeout(r, 1500);
        pidChild.once('exit', () => { clearTimeout(t); r(); });
      });
      result.pidstat = parsePidstatWait(pidOut);
    } finally {
      await killProcessGroup(srv.child, 600);
    }
  }

  if (hasBinary('hyperfine')) {
    let csEntryPath = join(
      ROOT_DIR,
      'suites/dev-check/entries',
      rt === 'bun' ? 'coldstart-nextrush-bun.ts' : rt === 'deno' ? 'coldstart-nextrush-deno.ts' : 'coldstart-nextrush-node.ts'
    );
    if (rt === 'node' && !existsSync(csEntryPath)) {
      csEntryPath = join(workDir, 'coldstart-nextrush-node.ts');
      writeFileSync(
        csEntryPath,
        `import { createApp } from '${join(ROOT_DIR, '../../packages/core/src/index.ts')}';
import { createRouter } from '${join(ROOT_DIR, '../../packages/router/src/index.ts')}';
import { createHandler } from '${join(ROOT_DIR, '../../packages/adapters/node/src/index.ts')}';
const app = createApp({ router: createRouter() });
for (let i = 0; i < 25; i++) app.get(\`/r\${i}/:id\`, (ctx) => ctx.json({ i, id: ctx.params.id }));
await app.ready();
createHandler(app);
`
      );
    }
    if (existsSync(csEntryPath)) {
      const bundleOut = join(workDir, `coldstart.${rt}.js`);
      const targetName = rt === 'node' ? 'node' : 'bun';
      const built = spawnSync('bun', [join(ROOT_DIR, 'suites/dev-check/lib/build.ts'), csEntryPath, bundleOut, targetName], { encoding: 'utf8' });
      if (built.status === 0) {
        const hfJson = join(osDir, 'hyperfine.json');
        const cmd = rt === 'deno' ? `deno run --allow-all --quiet ${bundleOut}` : `${rt} ${bundleOut}`;
        const hf = spawnSync('hyperfine', ['--warmup', '3', '--runs', '15', '--export-json', hfJson, cmd], {
          encoding: 'utf8',
          timeout: 45_000,
        });
        if (hf.status === 0 && existsSync(hfJson)) {
          const parsedHf = JSON.parse(readFileSync(hfJson, 'utf8'));
          const entry = parsedHf?.results?.[0];
          if (entry) {
            result.hyperfine = {
              medianMs: Math.round(entry.median * 10000) / 10,
              meanMs: Math.round(entry.mean * 10000) / 10,
              stddevMs: entry.stddev ? Math.round(entry.stddev * 10000) / 10 : null,
              runs: entry.times?.length || 15,
            };
          }
        }
      }
    }
  }

  if (!result.strace && !result.pidstat && !result.hyperfine) {
    result.status = 'UNAVAILABLE';
  }
  return result;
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
  const rateSweepFactors = parseRateSweepFactors(rawArgs['rate-sweep']);
  const durSec = parseDuration(duration);
  const warmSec = parseDuration(warmup);
  if (durSec < 30) {
    console.warn(`WARNING: steady duration "${duration}" (${durSec}s) < 30s — on a noisy developer host use --duration 30s or longer for accurate results.`);
  }
  const mode =
    rawArgs.mode === 'ci' || rawArgs.mode === 'dev'
      ? rawArgs.mode
      : rawArgs.strict === true
        ? 'ci'
        : 'dev';
  const pins = await selectQuietestDisjointPins({ sampleMs: 500 });
  const threads = Math.max(1, expandCpuList(pins.clientPin || '0').length || 2);
  const gov = checkCpuGovernorAndTurbo();
  const gitInfo = readGitInfo();
  const leaseHandle = rawArgs.leaseHeld === true
    ? { lease: null, release() {} }
    : acquireRunLease({
        runId: `xray-${process.pid}-${Date.now()}`,
        cpuReservation: { server: pins.serverPin, client: pins.clientPin, reserved: pins.reservedPin },
        outputDir: typeof rawArgs.out === 'string' ? resolve(rawArgs.out) : RESULTS_DIR,
        branch: gitInfo.branch ?? null,
        commit: gitInfo.commit ?? null,
      });
  let outDir = null;
  let workDir = null;

  try {
    outDir = typeof rawArgs.out === 'string'
      ? resolve(rawArgs.out)
      : createUniqueOutputDir(RESULTS_DIR, 'xray');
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
    const experimentManifest = buildExperimentManifest({
      scenarioManifestHash: scenarioManifest.manifestHash,
      runtime: rt,
      runtimeVersion,
      driver: hasBinary('wrk') ? 'wrk+oha' : 'oha',
      driverVersion: { wrk: toolsInfo.wrk, oha: toolsInfo.oha },
      warmup,
      duration,
      connections,
      offeredRate,
      pinning: { server: pins.serverPin, client: pins.clientPin },
      buildFingerprint: buildFreshness.fingerprint ?? null,
      sloPolicy: { sloMs },
      hostFingerprint: {
        noTurbo: readSysctlFile('/sys/devices/system/cpu/intel_pstate/no_turbo'),
        governor: gov.governors,
        perfEventParanoid: perfCapabilities.perfEventParanoid,
      },
    });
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
      experimentManifest,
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
        noTurbo: readSysctlFile('/sys/devices/system/cpu/intel_pstate/no_turbo'),
        epp: readSysctlFile('/sys/devices/system/cpu/cpu0/cpufreq/energy_performance_preference'),
        perfEventParanoid: readSysctlFile('/proc/sys/kernel/perf_event_paranoid'),
        perfCapabilities,
        telemetryStart,
        telemetryEnd: null,
        telemetryDelta: null,
        distFingerprint: buildFreshness.fingerprint ?? null,
      },
      tools: {
        wrk: hasBinary('wrk') ? readWrkVersion() : null,
        wrk2: hasBinary('wrk2'),
        oha: hasOha() ? readOhaVersion() : null,
        h2load: hasBinary('h2load'),
        inferno: hasBinary('inferno-collapse-perf'),
        hwloc: hasBinary('lstopo-no-graphics'),
        hotspot: hasBinary('hotspot'),
        traceCmd: hasBinary('trace-cmd'),
        bpftool: hasBinary('bpftool'),
      },
      passes: {},
    };

    if (passes.has(1)) out.passes.wire = await runPass1Wire({ target, rt, scenario, connections, threads, warmup, duration, diagDuration, offeredRate, sloMs, rateSweepFactors, pins, workDir });
    if (passes.has(2)) out.passes.pmu = await runPass2Pmu({ target, rt, scenario, connections, threads, warmup: diagWarmup, diagDuration, pins, workDir, extendedPmu: rawArgs['extended-pmu'] === true, enableTma: rawArgs.tma === true, frontendPmu: rawArgs['frontend-pmu'] === true, offeredRate });
    if (passes.has(3)) out.passes.cpu = await runPass3Cpu({ target, rt, scenario, connections, threads, warmup: diagWarmup, diagDuration, pins, outDir, workDir, enableNative: rawArgs.native === true, enableJitFlame: rawArgs['jit-flame'] === true, perfCapabilities });
    if (passes.has(4)) {
      out.passes.mem = await runPass4Mem({
        target,
        rt,
        scenario,
        connections,
        threads,
        warmup: diagWarmup,
        diagDuration,
        soakDuration,
        memIntervalMs,
        enableHeaptrack: rawArgs.heaptrack === true,
        baselineWrkRps: out.passes.wire?.wrk?.rps ?? null,
        pins,
        outDir,
        workDir,
      });
    }
    if (passes.has(5)) out.passes.os = await runPass5Os({ target, rt, scenario, connections, threads, diagDuration, pins, outDir, workDir });

    out.host.loadAvgEnd = hostLoadAverage();
    out.host.telemetryEnd = captureHostTelemetrySnapshot();
    out.host.telemetryDelta = summarizeHostTelemetryDelta(telemetryStart, out.host.telemetryEnd, Date.now() - runStartMs);
    const { clientCpuPeaks, clientSiblingNoisePeaks, serverSiblingNoisePeaks } = collectInterferencePeaks(
      out.passes.wire,
      out.passes.pmu
    );
    const logicalCpus = pins.logicalCpus ?? null;
    const tierInfo = classifyEvidenceTier({
      passesRun: [...passes],
      durationSec: durSec,
      warmupSec: warmSec,
      buildFreshness,
      hostLoadAvg: loadAvgStart,
      logicalCpus,
      clientCpuPeaks,
      clientSiblingNoisePeaks,
      serverSiblingNoisePeaks,
      minMuxPct: out.passes.pmu?.minMuxPct ?? null,
      pmuMuxValidity: out.passes.pmu?.muxValidity ?? null,
      mode,
    });
    out.verdictClass = tierInfo.tier;
    out.verdictReasons = tierInfo.reasons;
    const warnings = [...(tierInfo.warnings ?? [])];
    if (durSec < 30) {
      warnings.push(`short steady window (${durSec}s < 30s) — use --duration 30s or higher on noisy developer hosts`);
    }
    const nearSat = [
      out.passes.wire?.wrk?.clientCpuPct >= 63 ? `wrk(${out.passes.wire.wrk.clientCpuPct}%)` : null,
      out.passes.wire?.oha?.clientCpuPct >= 63 ? `oha(${out.passes.wire.oha.clientCpuPct}%)` : null,
    ].filter(Boolean);
    if (nearSat.length > 0 && out.passes.wire?.status !== 'INVALID_CLIENT_SATURATED') {
      warnings.push(`client CPU nearing saturation ceiling (${nearSat.join(', ')}; limit <${MAX_CLIENT_CPU_BUSY_PCT}%)`);
    }
    out.verdictWarnings = warnings;
    out.host.logicalCpus = logicalCpus;
    out.host.loadCap = maxHostLoadForCpus(logicalCpus);

    const effectiveOfferedRate = out.passes.wire?.oha?.offeredRate ?? offeredRate ?? null;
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
      offeredRate: effectiveOfferedRate,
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
        noTurbo: readSysctlFile('/sys/devices/system/cpu/intel_pstate/no_turbo'),
        governor: gov.governors,
        perfEventParanoid: perfCapabilities.perfEventParanoid,
      },
    });
    const outJsonPath = join(outDir, 'xray.json');
    writeFileSync(outJsonPath, JSON.stringify(out, null, 2) + '\n', 'utf8');

    const coreSnapText = (out.pinning.coreBusySnapshot ?? []).map((c) => `${c.cpus}:${c.busyPct}%`).join(', ');
    const serverCpuNote = [
      typeof out.passes.wire?.interference?.wrk?.serverCpuPct === 'number' ? `wrk=${out.passes.wire.interference.wrk.serverCpuPct}%` : null,
      typeof out.passes.wire?.interference?.oha?.serverCpuPct === 'number' ? `oha=${out.passes.wire.interference.oha.serverCpuPct}%` : null,
      typeof out.passes.pmu?.serverCpuPct === 'number' ? `pmu=${out.passes.pmu.serverCpuPct}%` : null,
    ].filter(Boolean).join(', ');
    const mdLines = [
      `# 5-Layer X-Ray Report (${rt} / ${scenarioId})`,
      '',
      `- **Verdict Eligibility:** \`${out.verdictClass}\` (warmup \`${warmup}\`, steady \`${duration}\`, diag \`${diagWarmup}/${diagDuration}\`, connections \`${connections}\`)${out.verdictReasons.length > 0 ? ` — ${out.verdictReasons.join('; ')}` : ''}`,
      ...(out.verdictWarnings.length > 0
        ? [`- **Warnings:** ${out.verdictWarnings.join('; ')}`]
        : []),
      ...(out.passes.wire?.status === 'INVALID_CLIENT_SATURATED' || out.passes.wire?.status === 'HOST_INTERFERENCE_DETECTED'
        ? [
            `- **Pass 1 Status:** \`${out.passes.wire.status}\` (${(out.passes.wire.saturatedTools ?? []).join(', ') || `siblingNoise=${out.passes.wire.interference?.clientSiblingNoisePct}%`})`,
          ]
        : []),
      `- **Commit:** \`${out.git.commit}${out.git.dirty ? '-dirty' : ''}\` | **Mode:** \`${mode}\` | **Runtime:** \`${out.runtimeVersion}\` | **dist:** \`${out.host.distFingerprint ?? 'src'}\` | **Pinning:** server=\`${pins.serverPin}\` client=\`${pins.clientPin}\` os=\`${pins.reservedPin}\` | **load:** \`${out.host.loadAvgStart} -> ${out.host.loadAvgEnd}\` (cap \`${out.host.loadCap}\` for \`${out.host.logicalCpus ?? '?'}\` CPUs)`,
      ...(coreSnapText ? [`- **Startup Core Busy Snapshot:** ${coreSnapText}`] : []),
      ...(serverCpuNote ? [`- **Server Core CPU:** ${serverCpuNote}`] : []),
      '',
      '## Summary',
      '',
      `- **Pass 1 Closed-Loop (wrk):** ${out.passes.wire?.wrk ? `${Math.round(out.passes.wire.wrk.rps)} rps (p50=${out.passes.wire.wrk.latency?.p50}, p99=${out.passes.wire.wrk.latency?.p99}, clientCPU=${out.passes.wire.wrk.clientCpuPct}%)` : 'n/a'}`,
      `- **Pass 1 Open-Loop (oha):** ${out.passes.wire?.oha ? `rate=${out.passes.wire.oha.offeredRate} -> p50=${out.passes.wire.oha.latency?.p50}, p95=${out.passes.wire.oha.p95Ms}ms, p99=${out.passes.wire.oha.latency?.p99}, p99.9=${out.passes.wire.oha.latency?.p999}, serverCPU=${out.passes.wire.serverCpuUsPerReq} us/req, clientCPU=${out.passes.wire.oha.clientCpuPct}%` : 'n/a'}`,
      `- **Pass 2 PMU (perf stat):** ${out.passes.pmu?.status === 'OK' ? `${out.passes.pmu.instructionsPerReq} insn/req, ${out.passes.pmu.cyclesPerReq} cyc/req, IPC=${out.passes.pmu.ipc}, effGHz=${out.passes.pmu.userEffectiveGhz?.value ?? 'n/a'}, migrations=${out.passes.pmu.cpuMigrations ?? 'n/a'}, branchMiss=${out.passes.pmu.branchMissPct}%, minMux=${out.passes.pmu.minMuxPct ?? 'n/a'}%${typeof out.passes.pmu.frontendMinMuxPct === 'number' ? ` (feMux=${out.passes.pmu.frontendMinMuxPct}%)` : ''}` : (out.passes.pmu?.status || 'skipped')}`,
      ...(out.passes.pmu?.tma
        ? [
            `- **Pass 2b Intel TMA L1:** Retiring=\`${out.passes.pmu.tma.retiringPct}%\`, BadSpec=\`${out.passes.pmu.tma.badSpecPct}%\`, Frontend=\`${out.passes.pmu.tma.frontendBoundPct}%\`, Backend=\`${out.passes.pmu.tma.backendBoundPct}%\` (minMux=\`${out.passes.pmu.tma.minMuxPct}%\`)`,
          ]
        : []),
      `- **Pass 4 Memory & GC:** ${out.passes.mem?.gc && out.passes.mem.gc.status !== 'unsupported' ? `minor=${out.passes.mem.gc.minorCount}, major=${out.passes.mem.gc.majorCount}, totalPause=${out.passes.mem.gc.totalPauseMs}ms, maxPause=${out.passes.mem.gc.maxPauseMs}ms, alloc/req=${out.passes.mem.gc.bytesAllocatedPerReq ?? 'n/a'}B, eluP99=${out.passes.mem.eventLoop?.p99Ms ?? 'n/a'}ms, PSS=${out.passes.mem.smapsAfter?.pssKb ?? 'n/a'}KB, USS=${out.passes.mem.smapsAfter?.ussKb ?? 'n/a'}KB, VmHWM=${out.passes.mem.vmHwmKb ?? 'n/a'}KB (approx), observerOverhead=${out.passes.mem.observerOverhead?.overheadPct ?? 'n/a'}%` : `GC=unsupported (${rt}), eluP99=${out.passes.mem?.eventLoop?.p99Ms ?? 'n/a'}ms, PSS=${out.passes.mem?.smapsAfter?.pssKb ?? 'n/a'}KB, USS=${out.passes.mem?.smapsAfter?.ussKb ?? 'n/a'}KB, VmHWM=${out.passes.mem?.vmHwmKb ?? 'n/a'}KB (approx), observerOverhead=${out.passes.mem?.observerOverhead?.overheadPct ?? 'n/a'}%`}`,
      `- **Host Telemetry:** thermal=\`${out.host.telemetryDelta?.thermalFreq?.status ?? 'n/a'}\` (${out.host.telemetryStart?.packageTempC?.value ?? 'n/a'}C -> ${out.host.telemetryEnd?.packageTempC?.value ?? 'n/a'}C, freq=${out.host.telemetryStart?.cpuFreqMhz?.value ?? 'n/a'} -> ${out.host.telemetryEnd?.cpuFreqMhz?.value ?? 'n/a'} MHz), PSI cpuSome=\`${out.host.telemetryDelta?.psiCpu?.somePct ?? 'n/a'}%\`, memSome=\`${out.host.telemetryDelta?.psiMemory?.somePct ?? 'n/a'}%\`, manifest=\`${out.scenarioManifest.manifestHash.slice(0, 12)}\``,
      `- **Pass 5 OS & Startup:** syscalls/req=${out.passes.os?.strace?.syscallsPerReq ?? 'n/a'}, cswch/s=${out.passes.os?.pidstat?.cswchPerSec ?? 'n/a'}, coldStart=${out.passes.os?.hyperfine?.medianMs ?? 'n/a'}ms`,
      ...((out.passes.wire?.rateSweep ?? []).length > 0
        ? [
            '',
            '## Open-Loop Rate Sweep (`oha`)',
            '',
            '| Load Factor | Offered RPS | Actual RPS | p50 | p95 | p99 | p99.9 | Client CPU | Server CPU |',
            '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
            ...out.passes.wire.rateSweep.map(
              (pt) => `| ${pt.factor}x | ${pt.offeredRate} | ${pt.rps} | ${pt.p50 ?? '-'} | ${pt.p95Ms ?? '-'}ms | ${pt.p99 ?? '-'} | ${pt.p999 ?? '-'} | ${pt.clientCpuPct ?? '-'}% | ${pt.serverCpuPct ?? '-'}% |`
            ),
          ]
        : []),
      '',
      '## Top CPU Hotspots (AI-Readable)',
      '',
      '| Rank | Self% | Total% | Function | Location |',
      '| ---: | ---: | ---: | --- | --- |',
      ...(out.passes.cpu?.hotspots ?? []).slice(0, 15).map((h, i) => `| ${i + 1} | ${h.selfPct}% | ${h.totalPct ?? '-'}% | \`${h.name}\` | \`${h.location || '-'}\` |`),
      ...(out.passes.cpu?.jitFlame?.status === 'OK'
        ? [
            '',
            '## Top Native + V8 JIT Frames (`perf inject --jit` + `inferno`)',
            '',
            `- **Open in Hotspot:** \`hotspot ${out.passes.cpu.jitFlame.dataPath}\``,
            '',
            '| Rank | Self% | Total% | Frame |',
            '| ---: | ---: | ---: | --- |',
            ...(out.passes.cpu.jitFlame.hotspots ?? []).slice(0, 15).map((h, i) => `| ${i + 1} | ${h.selfPct}% | ${h.totalPct ?? '-'}% | \`${h.name}\` |`),
          ]
        : []),
      '',
    ];
    writeFileSync(join(outDir, 'xray.md'), mdLines.join('\n'), 'utf8');

    if (typeof rawArgs.compare === 'string' && existsSync(rawArgs.compare)) {
      const before = JSON.parse(readFileSync(rawArgs.compare, 'utf8'));
      const diff = buildXrayDiff(before, out);
      writeFileSync(join(outDir, 'xray-diff.json'), JSON.stringify(diff, null, 2) + '\n', 'utf8');
      writeFileSync(join(outDir, 'xray-diff.md'), renderXrayDiffMarkdown(diff), 'utf8');
    }

    if (rawArgs['no-ledger'] !== true) {
      try {
        recordXrayRun(out, { artifactPath: outJsonPath });
      } catch (err) {
        console.warn(`WARNING: failed to persist X-Ray run to ledger: ${err?.message ?? err}`);
      }
    }

    return { outDir, outJsonPath, data: out };
  } finally {
    leaseHandle.release();
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs();
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  runXray(args)
    .then(({ outDir, data }) => {
      if (args.json) console.log(JSON.stringify(data, null, 2));
      else console.log(`X-Ray complete (${data.verdictClass}) -> ${outDir}/xray.md`);
      const enforceVerdict = args.strict === true || args.mode === 'ci' || data.profileMode === 'ci';
      if (enforceVerdict && !['VERDICT_ELIGIBLE', 'PUBLISHABLE'].includes(data.verdictClass)) {
        const label = args.strict === true ? 'Strict mode' : 'CI mode';
        console.error(`${label} rejected ${data.verdictClass} run: ${(data.verdictReasons ?? []).join('; ')}`);
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error(`xray.mjs failed: ${err.message}`);
      process.exit(1);
    });
}
