import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasOha } from '../../src/drivers/oha.js';
import { captureHostTelemetrySnapshot, summarizeHostTelemetryDelta } from '../../src/exec/host-telemetry.js';
import { getFreePort, killProcessGroup } from '../../src/exec/process-supervisor.js';
import { expandCpuList } from '../../src/exec/system.js';
import { startInterferenceWindow } from '../../src/measure/cpu-busy.js';
import { CORE_PERF_EVENTS, evaluateEventMuxValidity, hasPerf, startPerfStat } from '../../src/measure/perf-stat.js';
import { runOhaLoad } from '../../src/measure/xray-load-runner.js';
import { parseLatencyToMs } from '../../src/core/stats.js';
import { LISTEN_HOST } from '../../catalog/constants.js';
import { buildScenarioUrl, commandForRuntime, resolveTargetLaunch, startIsolatedServer } from '../xray/target-launch.mjs';

export async function measureOneTrial({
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
  const workDir = mkdtempSync(join(tmpdir(), 'nextrush-loop-trial-'));
  let srv = null;
  let perfHandle = null;
  let win = null;

  try {
    const target = resolveTargetLaunch(rt, { serverRel, entry }, workDir);
    srv = await startIsolatedServer({
      cmd: commandForRuntime(rt),
      args: target.baseArgs,
      port,
      pinCores: pins.serverPin,
    });
    const url = buildScenarioUrl(scenario, port);
    const clientCpus = pins.clientPin ? expandCpuList(pins.clientPin) : [];
    const threads = Math.max(1, clientCpus.length || 2);
    if (!hasOha()) throw new Error('Interleaved wire requires oha to be installed');

    const warmupStartedAt = new Date().toISOString();
    const warmupStartMs = Date.now();
    await runOhaLoad({ url, scenario, connections, threads, duration: pairWarmup, clientPin: pins.clientPin });
    const warmupEndedAt = new Date().toISOString();
    const actualWarmupSec = Math.round(((Date.now() - warmupStartMs) / 1000) * 100) / 100;

    const telemetryStart = captureHostTelemetrySnapshot();
    const measureStartedAt = new Date().toISOString();
    const trialStartMs = Date.now();
    const serverCpus = pins.serverCpus ?? (pins.serverPin ? expandCpuList(pins.serverPin) : []);
    win = clientCpus.length > 0
      ? startInterferenceWindow({
          clientCpus,
          clientSiblingCpus: pins.clientSiblingCpus ?? [],
          serverCpus,
          serverSiblingCpus: pins.serverSiblingCpus ?? [],
          osCpus: pins.osCpus ?? [],
        })
      : null;

    if (capturePmu) {
      if (!hasPerf()) throw new Error('--metric cyc/insn requires Linux perf');
      perfHandle = startPerfStat(srv.child.pid, { events: CORE_PERF_EVENTS });
    }

    const res = await runOhaLoad({ url, scenario, connections, threads, duration: pairDuration, clientPin: pins.clientPin });
    const measureEndedAt = new Date().toISOString();
    const actualMeasureSec = Math.round(((Date.now() - trialStartMs) / 1000) * 100) / 100;
    const intf = win?.stop() ?? null;
    win = null;
    const telemetryEnd = captureHostTelemetrySnapshot();
    const telemetryDelta = summarizeHostTelemetryDelta(telemetryStart, telemetryEnd, Date.now() - trialStartMs);

    let pmuParsed = null;
    if (perfHandle?.active) {
      pmuParsed = await perfHandle.stop(res.requests || 0);
      perfHandle = null;
      if (pmuParsed) {
        pmuParsed.muxValidity = evaluateEventMuxValidity(pmuParsed, 'CORE');
        if (!pmuParsed.muxValidity.valid) {
          pmuParsed.cyclesPerReq = null;
          pmuParsed.userCyclesPerReq = null;
          pmuParsed.instructionsPerReq = null;
        }
      }
    }

    const hasResponseErrors =
      (res.errors?.nonOk ?? 0) > 0 ||
      (res.errors?.total ?? 0) > 0 ||
      res.distributionIntegrity?.valid === false;

    return {
      rps: res.rps,
      p99Ms: parseLatencyToMs(res.latency?.p99),
      p999Ms: parseLatencyToMs(res.latency?.p999),
      invalidResponse: hasResponseErrors,
      errors: res.errors ?? null,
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
      saturated: intf ? Boolean(intf.saturated) : null,
      noisy: intf ? Boolean(intf.noisy) : null,
    };
  } finally {
    win?.stop();
    if (perfHandle?.active) {
      try {
        await perfHandle.stop(0);
      } catch {
      }
    }
    if (srv?.child) await killProcessGroup(srv.child, 700);
    rmSync(workDir, { recursive: true, force: true });
  }
}
