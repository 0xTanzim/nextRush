#!/usr/bin/env node

/**
 * CPU/allocation profiling entry point — captures a CPU profile, before/after
 * heap snapshots, a GC-event summary, and an event-loop-utilization sample
 * for one named scenario against one running benchmark server.
 *
 * Distinct from run.js's six-server throughput comparison (design.md D1):
 * this profiles ONE server on ONE scenario in depth, rather than comparing
 * many servers' throughput. Diagnostic-only — never wired into CI.
 *
 * Usage:
 *   node scripts/profile.js --scenario hello-world
 *   node scripts/profile.js --scenario route-params --duration 30s
 *   node scripts/profile.js --scenario post-json --server nextrush-v4.js
 */

import { readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { SCENARIOS } from '../catalog/scenarios.js';
import { BASE_URL, LISTEN_HOST, PORT } from '../catalog/constants.js';
import { getDriver } from '../src/drivers/index.js';
import { summarizeGcEvents } from '../src/measure/gc-summary.js';
import { takeHeapSnapshot } from '../src/exec/inspector-client.js';
import { parseArgs } from '../src/core/args.js';
import { startPerfStat } from '../src/measure/perf-stat.js';
import { parseProfileArgs } from '../src/cli/profile-args.js';
import { captureGitProvenance, captureNextRushEffectiveOptions } from '../src/measure/provenance.js';
import { ensureDir, saveResults } from '../src/core/fsx.js';
import { logError, logHeader, logResult, logStep, log } from '../src/core/logging.js';
import { RESULTS_DIR } from '../src/core/paths.js';
import { startServer, stopServer } from '../src/exec/server.js';
import { allocateDisjointPins, resolveClientThreads } from '../src/exec/system.js';
import { timestamp } from '../src/core/time.js';

const INSPECT_PORT = 9339;
const ELU_POLL_INTERVAL_MS = 1000;

/** Polls the diagnostic /__elu-sample route until stopped, returning an ELU summary. */
function pollElu(baseUrl) {
  const samples = [];
  let inFlight = false;
  const interval = setInterval(async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const res = await fetch(`${baseUrl}/__elu-sample`, { signal: AbortSignal.timeout(800) });
      samples.push(await res.json());
    } catch {
      // server may be between requests during shutdown; drop the sample
    } finally {
      inFlight = false;
    }
  }, ELU_POLL_INTERVAL_MS);
  interval.unref?.();

  return {
    stop() {
      clearInterval(interval);
      if (samples.length === 0) return { samples: 0, avgUtilization: 0 };
      const avgUtilization = samples.reduce((sum, s) => sum + s.utilization, 0) / samples.length;
      return { samples: samples.length, avgUtilization };
    },
  };
}

async function main() {
  const rawArgs = parseArgs();
  let profileArgs;
  try {
    profileArgs = parseProfileArgs(rawArgs);
  } catch (error) {
    logError(error.message);
    process.exit(1);
  }

  const scenario = SCENARIOS.find((s) => s.id === profileArgs.scenario);
  if (!scenario) {
    logError(`Unknown scenario "${profileArgs.scenario}". Available: ${SCENARIOS.map((s) => s.id).join(', ')}`);
    process.exit(1);
  }

  logHeader('CPU / Allocation Profiling');
  logResult('Scenario', scenario.id);
  logResult('Server', profileArgs.server);
  logResult('Duration', profileArgs.duration);

  const runId = timestamp();
  const profileDir = join(RESULTS_DIR, runId, 'profile');
  ensureDir(profileDir);

  const runtime = profileArgs.server.startsWith('bun/') ? 'bun' : 'node';
  const useInspect = runtime === 'node' && profileArgs.heapSnapshot;
  const useCpuProf = runtime === 'node' && profileArgs.cpuProf;

  const pins = allocateDisjointPins();
  logStep(`Starting server (${runtime})...`);
  const handle = await startServer(profileArgs.server, PORT, {
    runtime,
    traceGc: runtime === 'node',
    pinCores: pins.serverPin,
    inspectPort: useInspect ? INSPECT_PORT : null,
    cpuProfDir: useCpuProf ? profileDir : null,
    env: { ENABLE_ELU_SAMPLE: '1' },
  });

  const baseUrl = `${BASE_URL}`;
  let heapBefore = null;
  let elu = null;
  let perfHandle = null;

  try {
    if (useInspect) {
      logStep('Taking before-load heap snapshot...');
      heapBefore = await takeHeapSnapshot(INSPECT_PORT);
      elu = pollElu(baseUrl);
    }

    perfHandle = rawArgs.perf === true ? startPerfStat(handle.child.pid) : null;
    const { threads } = resolveClientThreads(3, pins.clientPin);
    logStep(`Running load generator for ${profileArgs.duration}...`);
    let wrkResult;
    try {
      wrkResult = await getDriver(typeof rawArgs.tool === 'string' ? rawArgs.tool : 'wrk').run({
        url: `${baseUrl}${scenario.path}`,
        scenario,
        connections: profileArgs.connections,
        threads,
        duration: profileArgs.duration,
        pinCores: pins.clientPin,
        runId,
      });
    } finally {
      if (perfHandle) {
        const perf = await perfHandle.stop(wrkResult?.requests ?? 0);
        if (perf) logResult('Perf IPC / cycles', `${perf.ipc ?? 'n/a'} IPC (${perf.cyclesPerReq ?? 'n/a'} cyc/req)`);
      }
    }
    logResult('Requests/sec', wrkResult.rps.toFixed(1));

    const eluSummary = elu ? elu.stop() : { samples: 0, avgUtilization: 0 };

    let heapAfter = null;
    if (useInspect) {
      logStep('Taking after-load heap snapshot...');
      heapAfter = await takeHeapSnapshot(INSPECT_PORT);
    }

    if (heapBefore) writeFileSync(join(profileDir, `${scenario.id}.heapsnapshot-before`), heapBefore, 'utf-8');
    if (heapAfter) writeFileSync(join(profileDir, `${scenario.id}.heapsnapshot-after`), heapAfter, 'utf-8');

    logStep('Stopping server (flushing CPU profile)...');
    await stopServer(handle);

    if (useCpuProf) {
      renameCpuProfile(profileDir, scenario.id);
    }

    const gcSummary = summarizeGcEvents(handle.gcEvents);

    const summary = {
      runId,
      timestamp: new Date().toISOString(),
      scenario: scenario.id,
      server: profileArgs.server,
      runtime,
      duration: profileArgs.duration,
      connections: profileArgs.connections,
      requestsPerSec: wrkResult.rps,
      gc: gcSummary,
      eventLoopUtilization: eluSummary,
      git: captureGitProvenance(),
      nextrushEffectiveOptions: captureNextRushEffectiveOptions({ host: LISTEN_HOST }),
    };
    saveResults(profileDir, 'profile-summary.json', summary);

    log(`\nProfile written to ${profileDir}`);
  } catch (error) {
    logError(`Profiling run failed: ${error.message}`);
    elu?.stop();
    await perfHandle?.stop(0);
    await stopServer(handle);
    process.exit(1);
  }
}

/** Node's --cpu-prof writes a generated filename; rename it to the scenario id for discoverability. */
function renameCpuProfile(profileDir, scenarioId) {
  const files = readdirSync(profileDir).filter((f) => f.endsWith('.cpuprofile'));
  if (files.length === 0) return;
  renameSync(join(profileDir, files[0]), join(profileDir, `${scenarioId}.cpuprofile`));
}

main();
