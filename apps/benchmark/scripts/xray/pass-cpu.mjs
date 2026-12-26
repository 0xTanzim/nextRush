import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { LISTEN_HOST } from '../../catalog/constants.js';
import { hasBinary } from '../../src/core/binary.js';
import { hasOha } from '../../src/drivers/oha.js';
import { probePerfCapabilities } from '../../src/exec/perf-capabilities.js';
import { getFreePort, killProcessGroup } from '../../src/exec/process-supervisor.js';
import { hasPerf } from '../../src/measure/perf-stat.js';
import { runOhaLoad, runWrkLoad } from '../../src/measure/xray-load-runner.js';
import { parseCpuProfileMarkdown, parseDeoptLog, parseFoldedStacks, summarizeV8CpuProfileJson } from '../../src/measure/xray-parsers.js';
import { buildScenarioUrl, commandForRuntime, startIsolatedServer } from './target-launch.mjs';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function runNodeJitFlameSubpass({ target, scenario, connections, threads, warmup, diagDuration, pins, cpuDir, workDir, perfCapabilities = null }) {
  if (!hasPerf() || !hasBinary('inferno-collapse-perf')) {
    return { status: 'UNAVAILABLE', reason: 'perf or inferno-collapse-perf missing' };
  }
  const cap = perfCapabilities ?? probePerfCapabilities();
  if (!cap.perfRecord?.available) {
    return { status: 'BLOCKED', reason: cap.perfRecord?.reason ?? 'perf record capability probe failed' };
  }
  const jitDir = join(cpuDir, 'jit');
  mkdirSync(jitDir, { recursive: true });
  const rawData = join(jitDir, 'perf-raw.data');
  const jitData = join(jitDir, 'perf-jit.data');
  const foldedPath = join(cpuDir, 'perf-jit.folded');
  const svgPath = join(cpuDir, 'perf-jit.svg');
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  const nodeArgs = ['--perf-prof', '--perf-prof-unwinding-info', '--interpreted-frames-native-stack', `--perf-prof-path=${jitDir}`, ...target.baseArgs];
  let srv;
  try {
    srv = await startIsolatedServer({ cmd: 'perf', args: ['record', '-k', '1', '-e', 'cycles:u', '-F', '999', '-g', '-o', rawData, '--', 'node', ...nodeArgs], port, pinCores: pins.serverPin });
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
  if (!existsSync(rawData)) return { status: 'FAILED', reason: 'perf-raw.data not created' };
  const inj = spawnSync('perf', ['inject', '--jit', '-i', rawData, '-o', jitData], { cwd: jitDir, encoding: 'utf8', timeout: 60_000 });
  if (inj.status !== 0 || !existsSync(jitData)) return { status: 'FAILED', reason: (inj.stderr || inj.stdout || 'perf inject --jit failed').trim() };
  const scr = spawnSync('perf', ['script', '-i', jitData], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 60_000 });
  if (scr.status !== 0 || !scr.stdout.trim()) return { status: 'FAILED', reason: (scr.stderr || 'perf script produced no samples').trim() };
  const col = spawnSync('inferno-collapse-perf', [], { input: scr.stdout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
  if (col.status !== 0 || !col.stdout.trim()) return { status: 'FAILED', reason: (col.stderr || 'inferno-collapse-perf failed').trim() };
  writeFileSync(foldedPath, col.stdout, 'utf8');
  let svgFile = null;
  if (hasBinary('inferno-flamegraph')) {
    const fg = spawnSync('inferno-flamegraph', ['--title', `NextRush ${scenario.id} (native+JIT)`], { input: col.stdout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
    if (fg.status === 0 && fg.stdout.trim()) {
      writeFileSync(svgPath, fg.stdout, 'utf8');
      svgFile = svgPath;
    }
  }
  try { rmSync(rawData, { force: true }); } catch {}
  return { status: 'OK', dataPath: jitData, foldedPath, svgPath: svgFile, hotspots: parseFoldedStacks(col.stdout, 20) };
}

export async function runPass3Cpu({ target, rt, scenario, connections, threads, warmup, diagDuration, pins, outDir, workDir, enableNative, enableJitFlame = false, perfCapabilities = null }) {
  const cpuDir = join(outDir, 'cpu');
  mkdirSync(cpuDir, { recursive: true });
  const port = await getFreePort(LISTEN_HOST);
  const url = buildScenarioUrl(scenario, port);
  let hotspots = [];
  let artifacts = [];
  let deopts = null;

  if (rt === 'node') {
    let flamePreload = null;
    try { flamePreload = createRequire(import.meta.url).resolve('@platformatic/flame/preload.js'); } catch {}
    if (flamePreload) {
      const fArgs = [...target.baseArgs.slice(0, -1), '-r', flamePreload, target.baseArgs[target.baseArgs.length - 1]];
      const srv = await startIsolatedServer({ cmd: 'node', args: fArgs, port, pinCores: pins.serverPin, cwd: cpuDir, env: { FLAME_AUTO_START: 'false', FLAME_MD_FORMAT: 'detailed' }, collectOutput: true });
      try {
        if (hasBinary('wrk')) await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p3-warmup' });
        process.kill(srv.child.pid, 'SIGUSR2');
        await SLEEP(150);
        await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-flame' });
        process.kill(srv.child.pid, 'SIGUSR2');
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          if (readdirSync(cpuDir).find((f) => f.startsWith('cpu-') && f.endsWith('.pb'))) { await SLEEP(250); break; }
          await SLEEP(100);
        }
      } finally {
        await killProcessGroup(srv.child, 800);
      }
      const pbFile = readdirSync(cpuDir).sort().find((f) => f.startsWith('cpu-') && f.endsWith('.pb'));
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
      const mdFile = files.find((f) => f.startsWith('cpu-') && f.endsWith('.summary.md')) || files.find((f) => f.startsWith('cpu-') && f.endsWith('.md')) || files.find((f) => f.endsWith('.md'));
      if (mdFile) hotspots = parseCpuProfileMarkdown(readFileSync(join(cpuDir, mdFile), 'utf8'));
    } else {
      const srv = await startIsolatedServer({ cmd: 'node', args: ['--cpu-prof', `--cpu-prof-dir=${cpuDir}`, '--trace-deopt', ...target.baseArgs], port, pinCores: pins.serverPin, collectOutput: true });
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
    const deoptSrv = await startIsolatedServer({ cmd: 'node', args: ['--trace-deopt', ...target.baseArgs], port, pinCores: pins.serverPin, collectOutput: true });
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: '4s', clientPin: pins.clientPin, workDir, name: 'p3-deopt' });
      deopts = parseDeoptLog(deoptSrv.getStdout() + '\n' + deoptSrv.getStderr());
    } finally {
      await killProcessGroup(deoptSrv.child, 600);
    }
  } else if (rt === 'bun') {
    const bunPreload = join(workDir, 'bun-prof-exit.js');
    writeFileSync(bunPreload, "process.on('SIGINT', () => process.exit(0));\nprocess.on('SIGTERM', () => process.exit(0));\n");
    const srv = await startIsolatedServer({ cmd: 'bun', args: buildBunPass3Args(target.baseArgs, cpuDir, bunPreload), port, pinCores: pins.serverPin, collectOutput: true });
    try {
      if (hasBinary('wrk')) await runWrkLoad({ url, scenario, connections, threads, duration: warmup, clientPin: pins.clientPin, workDir, name: 'p3-warmup' });
      await runWrkLoad({ url, scenario, connections, threads, duration: diagDuration, clientPin: pins.clientPin, workDir, name: 'p3-bunprof' });
    } finally {
      await new Promise((resolveBun) => {
        const t = setTimeout(resolveBun, 4500);
        srv.child.once('close', () => { clearTimeout(t); resolveBun(); });
        try { process.kill(srv.child.pid, 'SIGINT'); } catch { clearTimeout(t); resolveBun(); }
      });
      await SLEEP(200);
      await killProcessGroup(srv.child, 600);
    }
    const files = readdirSync(cpuDir).sort();
    artifacts = files.map((f) => join(cpuDir, f));
    const mdFile = files.find((f) => f.endsWith('.md'));
    if (mdFile) hotspots = parseCpuProfileMarkdown(readFileSync(join(cpuDir, mdFile), 'utf8'));
  } else {
    const srv = await startIsolatedServer({ cmd: 'deno', args: ['run', '--allow-all', '--quiet', `--v8-flags=--cpu-prof,--cpu-prof-dir=${cpuDir}`, target.file], port, pinCores: pins.serverPin });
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
    const srv = await startIsolatedServer({ cmd: 'samply', args: ['record', '--save-only', '-o', samplyOut, '--', commandForRuntime(rt), ...target.baseArgs], port, pinCores: pins.serverPin });
    try {
      await runWrkLoad({ url, scenario, connections, threads, duration: '5s', clientPin: pins.clientPin, workDir, name: 'p3-samply' });
    } finally {
      await killProcessGroup(srv.child, 1200);
    }
    if (existsSync(samplyOut)) nativeArtifact = samplyOut;
  }

  let jitFlame = null;
  if (enableJitFlame && rt === 'node') {
    jitFlame = await runNodeJitFlameSubpass({ target, scenario, connections, threads, warmup, diagDuration, pins, cpuDir, workDir, perfCapabilities });
    if (jitFlame.foldedPath) artifacts.push(jitFlame.foldedPath);
    if (jitFlame.svgPath) artifacts.push(jitFlame.svgPath);
  }

  return { status: hotspots.length > 0 ? 'OK' : 'PARTIAL', hotspots: hotspots.slice(0, 20), deopts, artifacts, nativeArtifact, jitFlame };
}
