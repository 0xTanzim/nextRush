import { METRICS_INTERVAL_MS } from '../config/constants.js';
import { getScenario } from '../config/scenarios.js';
import {
  aggregateLatency,
  analyzeCpuSamples,
  analyzeGcEvents,
  analyzeMemorySamples,
  analyzeSampleCoverage,
  MIN_SAMPLE_COVERAGE_PCT,
  computeStats,
  filterValidRuns,
  log,
  logError,
  logHeader,
  logResult,
  logStep,
  logWarn,
  isInvalidRun,
  sleep,
  startMetricsSampling,
  startServer,
  stopServer,
} from './utils.js';
import { buildUrl, cleanupWrkScripts, finalizeSessionMetrics, runBenchmark, warmup, warmupScenario } from './bench-exec.js';
import { startPerfStat } from './lib/perf-stat.js';
import { connectionsForScenario } from './lib/scenario-connections.js';

async function benchmarkFrameworkOnePass(tool, framework, opts) {
  const { port, scenarios, connections, duration, threads, profile, pinCores, clientPinCores, traceGc, runId, enablePerf, perfEvents } = opts;
  const results = { framework: framework.name, scenarios: {} };

  const warmupFailures = [];
  let serverHandle;
  let metrics;
  try {
    logStep(`Starting ${framework.name} server...`);
    serverHandle = await startServer(framework.file, port, { traceGc, pinCores, runtime: framework.runtime ?? 'node' });
    logStep(`Server started (PID: ${serverHandle.child.pid})`);

    logStep(`Warming up framework (${profile.warmupDuration})...`);
    await warmup(tool, profile.warmupDuration, port, warmupFailures, clientPinCores, runId);

    metrics = startMetricsSampling(serverHandle.child.pid, METRICS_INTERVAL_MS);

    for (const scenario of scenarios) {
      logStep(`Scenario: ${scenario.name}`);

      const scenarioResults = { scenario: scenario.name, scenarioId: scenario.id, concurrencyResults: {} };

      for (const conn of connectionsForScenario(scenario, connections)) {
        log(`  Connections: ${conn}`);
        const warmup = await warmupScenario(tool, scenario, profile.scenarioWarmupDuration, port, runId, warmupFailures, clientPinCores, { connections: conn });
        const perfHandle = enablePerf ? startPerfStat(serverHandle.child.pid, { events: perfEvents }) : null;
        let result;
        try {
          result = await runBenchmark(tool, {
            url: buildUrl(scenario, port),
            connections: conn,
            threads,
            duration,
            scenario,
            clientPinCores,
            runId,
          });
        } finally {
          if (perfHandle) {
            const perf = await perfHandle.stop(result?.requests ?? 0);
            if (perf && result) result.perf = perf;
          }
        }
        if (isInvalidRun(scenario, result)) {
          logWarn(`    Non-2xx (${result.errors.nonOk}) in a success scenario — run excluded from stats.`);
        }
        logResult('    RPS', Math.round(result.rps).toLocaleString());
        logResult('    Latency p50', result.latency.p50 || 'N/A');
        logResult('    Latency p99', result.latency.p99 || 'N/A');
        if (result.perf) {
          logResult('    Perf', `${result.perf.ipc ?? '—'} IPC · ${result.perf.cyclesPerReq ?? '—'} cycles/req`);
        }

        scenarioResults.concurrencyResults[conn] = { connections: conn, warmup, run: result };
      }

      results.scenarios[scenario.id] = scenarioResults;
      if (scenario !== scenarios[scenarios.length - 1] && profile.pauseBetweenTestsMs > 0) {
        await sleep(profile.pauseBetweenTestsMs);
      }
    }

    if (warmupFailures.length > 0) results.warmupFailures = warmupFailures;
    Object.assign(results, finalizeSessionMetrics(metrics, serverHandle, { warnOnStarved: false }));
  } catch (err) {
    logError(`Failed benchmarking ${framework.name}: ${err.message}`);
    results.error = err.message;
  } finally {
    metrics?.stop();
    if (serverHandle) {
      logStep(`Stopping ${framework.name} server...`);
      await stopServer(serverHandle);
    }
  }

  return results;
}

export function mergePassResults(passResults, framework, frameworkId) {
  const merged = { framework: framework.name, frameworkId, scenarios: {} };
  const first = passResults[0];
  if (!first || first.error) {
    return { ...merged, error: first?.error ?? 'no passes completed' };
  }

  for (const scenarioId of Object.keys(first.scenarios)) {
    const scenarioMeta = first.scenarios[scenarioId];
    const scenarioResults = { scenario: scenarioMeta.scenario, scenarioId, concurrencyResults: {} };

    for (const conn of Object.keys(scenarioMeta.concurrencyResults)) {
      const scenario = getScenario(scenarioId) ?? { id: scenarioId };
      const runResults = passResults
        .filter((p) => !p.error)
        .map((p) => p.scenarios[scenarioId]?.concurrencyResults[conn]?.run)
        .filter(Boolean);

      const { valid, anyInvalid, allInvalid } = filterValidRuns(scenario, runResults);
      const measured = valid.length ? valid : runResults;
      const stats = computeStats(measured.map((r) => r.rps));
      const latency = aggregateLatency(measured);

      const warmup =
        passResults.map((p) => p.scenarios?.[scenarioId]?.concurrencyResults?.[conn]?.warmup).find(Boolean) ?? null;
      scenarioResults.concurrencyResults[conn] = {
        connections: Number(conn),
        warmup,
        runs: runResults,
        validRuns: valid.length,
        stats,
        latency,
        invalid: anyInvalid,
        allInvalid,
        summary: {
          rpsMean: stats.mean,
          rpsStddev: stats.stddev,
          rpsMin: stats.min,
          rpsMax: stats.max,
          cv: stats.cv,
        },
      };
    }

    merged.scenarios[scenarioId] = scenarioResults;
  }

  const passesWithMetrics = passResults.filter((p) => !p.error && p.memory);
  merged.memory = averageMetric(passesWithMetrics, 'memory');
  merged.cpu = averageMetric(passesWithMetrics, 'cpu');
  merged.gc = averageMetric(passesWithMetrics, 'gc');
  const coverage = averageMetric(
    passResults.filter((p) => !p.error && p.sampleCoverage),
    'sampleCoverage'
  );
  if (coverage) {
    merged.sampleCoverage = {
      ...coverage,
      starved: (coverage.coveragePct ?? 0) < MIN_SAMPLE_COVERAGE_PCT,
    };
  }

  const allFailures = passResults
    .filter((p) => !p.error && p.warmupFailures)
    .flatMap((p) => p.warmupFailures);
  if (allFailures.length > 0) {
    merged.warmupFailures = [...new Set(allFailures)];
  }

  return merged;
}

const BYTE_UNIT_FACTOR = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };

function parseFormattedBytes(text) {
  const match = /^([\d.]+)\s*(B|KB|MB|GB)$/.exec(String(text ?? '').trim());
  if (!match) return null;
  return parseFloat(match[1]) * BYTE_UNIT_FACTOR[match[2]];
}

export function averageMetric(passes, key) {
  if (passes.length === 0) return undefined;
  const keys = Object.keys(passes[0][key] ?? {});
  const out = {};
  for (const k of keys) {
    if (k === 'rssPeak') {
      const withBytes = passes
        .map((p) => ({ raw: p[key]?.[k], bytes: parseFormattedBytes(p[key]?.[k]) }))
        .filter((v) => v.bytes !== null);
      out[k] = withBytes.length
        ? withBytes.reduce((max, cur) => (cur.bytes > max.bytes ? cur : max)).raw
        : passes[0][key]?.[k];
      continue;
    }
    const values = passes.map((p) => p[key]?.[k]).filter((v) => typeof v === 'number');
    out[k] = values.length ? values.reduce((a, b) => a + b, 0) / values.length : passes[0][key]?.[k];
  }
  return out;
}

export function rotate(items, offset) {
  const n = items.length;
  if (n === 0) return [];
  const shift = ((offset % n) + n) % n;
  return [...items.slice(shift), ...items.slice(0, shift)];
}

export async function runRotatedComparison(tool, frameworksById, frameworkIds, opts) {
  const { runs, ...passOpts } = opts;
  const passesByFramework = {};
  for (const id of frameworkIds) passesByFramework[id] = [];

  const positionLog = [];
  for (let repeat = 0; repeat < runs; repeat++) {
    const order = rotate(frameworkIds, repeat);
    positionLog.push({ repeat, order: [...order] });

    for (const frameworkId of order) {
      logHeader(`Benchmarking: ${frameworksById[frameworkId].name} (repeat ${repeat + 1}/${runs})`);
      const pass = await benchmarkFrameworkOnePass(tool, frameworksById[frameworkId], passOpts);
      passesByFramework[frameworkId].push(pass);

      const isVeryLastPass = repeat === runs - 1 && order.indexOf(frameworkId) === order.length - 1;
      if (!isVeryLastPass) await sleep(opts.profile.cooldownMs);
    }
  }

  const resultsByFramework = {};
  for (const id of frameworkIds) {
    resultsByFramework[id] = mergePassResults(passesByFramework[id], frameworksById[id], id);
  }

  if (opts.runId) cleanupWrkScripts(opts.runId);

  return { resultsByFramework, positionLog };
}
