import { getScenario } from '../catalog/scenarios.js';
import { aggregateLatency, computeStats, filterValidRuns } from '../src/core/stats.js';
import { MIN_SAMPLE_COVERAGE_PCT } from '../src/measure/metrics.js';
import { log, logHeader, logStep } from '../src/core/logging.js';
import { sleep } from '../src/core/time.js';
import { cleanupWrkScripts, warmupScenario } from '../src/measure/bench-exec.js';
import { measureRun, runFrameworkSession } from '../src/measure/measure-session.js';
import { connectionsForScenario } from '../src/measure/scenario-connections.js';

async function benchmarkFrameworkOnePass(tool, framework, opts) {
  const { port, scenarios, connections, profile, clientPinCores, runId } = opts;
  const results = { framework: framework.name, scenarios: {} };

  return runFrameworkSession(
    tool,
    framework,
    opts,
    results,
    async ({ serverPid, serverStarttime, warmupFailures, telemetry }) => {
      const session = { ...opts, serverPid, serverStarttime, telemetry };

      for (const scenario of scenarios) {
        logStep(`Scenario: ${scenario.name}`);

        const scenarioResults = { scenario: scenario.name, scenarioId: scenario.id, concurrencyResults: {} };

        for (const conn of connectionsForScenario(scenario, connections)) {
          log(`  Connections: ${conn}`);
          const warmup = await warmupScenario(tool, scenario, profile.scenarioWarmupDuration, port, runId, warmupFailures, clientPinCores, { connections: conn });
          const result = await measureRun(tool, scenario, conn, session);
          scenarioResults.concurrencyResults[conn] = { connections: conn, warmup, run: result };
        }

        results.scenarios[scenario.id] = scenarioResults;
        if (scenario !== scenarios[scenarios.length - 1] && profile.pauseBetweenTestsMs > 0) {
          await sleep(profile.pauseBetweenTestsMs);
        }
      }
    },
    { warnOnStarved: false, cleanupScripts: false }
  );
}

export function mergePassResults(passResults, framework, frameworkId) {
  const merged = { framework: framework.name, frameworkId, scenarios: {} };
  const passErrors = passResults
    .map((p, idx) => (p?.error ? { pass: idx + 1, error: p.error } : null))
    .filter(Boolean);
  const firstOk = passResults.find((p) => p && !p.error && p.scenarios);
  if (!firstOk) {
    return {
      ...merged,
      ...(passErrors.length > 0 ? { passErrors } : {}),
      error: passErrors[0]?.error ?? 'no passes completed',
    };
  }

  for (const scenarioId of Object.keys(firstOk.scenarios)) {
    const scenarioMeta = firstOk.scenarios[scenarioId];
    const scenarioResults = { scenario: scenarioMeta.scenario, scenarioId, concurrencyResults: {} };

    for (const conn of Object.keys(scenarioMeta.concurrencyResults)) {
      const scenario = getScenario(scenarioId) ?? { id: scenarioId };
      const runResults = passResults
        .filter((p) => p && !p.error)
        .map((p) => p.scenarios[scenarioId]?.concurrencyResults[conn]?.run)
        .filter(Boolean);

      const { valid, anyInvalid, allInvalid } = filterValidRuns(scenario, runResults);
      const stats = allInvalid ? null : computeStats(valid.map((r) => r.rps));
      const latency = allInvalid ? { p50: 'N/A', p99: 'N/A' } : aggregateLatency(valid);

      const warmup =
        passResults.map((p) => p?.scenarios?.[scenarioId]?.concurrencyResults?.[conn]?.warmup).find(Boolean) ?? null;
      scenarioResults.concurrencyResults[conn] = {
        connections: Number(conn),
        warmup,
        runs: runResults,
        validRuns: valid.length,
        stats,
        latency,
        invalid: anyInvalid || passErrors.length > 0,
        allInvalid,
        summary: stats
          ? {
              rpsMean: stats.mean,
              rpsStddev: stats.stddev,
              rpsMin: stats.min,
              rpsMax: stats.max,
              cv: stats.cv,
            }
          : null,
      };
    }

    merged.scenarios[scenarioId] = scenarioResults;
  }

  if (passErrors.length > 0) {
    merged.passErrors = passErrors;
    merged.error = `${passErrors.length}/${passResults.length} rotation pass(es) failed: ${passErrors[0].error}`;
  }

  const passesWithMetrics = passResults.filter((p) => !p.error && p.memory);
  merged.memory = averageMetric(passesWithMetrics, 'memory');
  merged.cpu = averageMetric(passesWithMetrics, 'cpu');
  merged.gc = averageMetric(passesWithMetrics, 'gc');
  const perPassCoverage = passResults
    .filter((p) => !p.error && p.sampleCoverage)
    .map((p, idx) => ({ pass: idx + 1, ...p.sampleCoverage }));
  const coverage = averageMetric(
    passResults.filter((p) => !p.error && p.sampleCoverage),
    'sampleCoverage'
  );
  if (coverage) {
    const pctValues = perPassCoverage
      .map((c) => c.coveragePct)
      .filter((v) => typeof v === 'number' && Number.isFinite(v));
    merged.sampleCoverage = {
      ...coverage,
      minCoveragePct: pctValues.length > 0 ? Math.min(...pctValues) : null,
      perPass: perPassCoverage,
      starved:
        perPassCoverage.some((c) => c.starved === true) ||
        (coverage.coveragePct ?? 0) < MIN_SAMPLE_COVERAGE_PCT,
    };
  }
  const cgroupEntries = passResults.filter((p) => !p.error && p.cgroupMemory).map((p) => p.cgroupMemory);
  if (cgroupEntries.length > 0) {
    merged.cgroupMemory = {
      ...cgroupEntries[0],
      perPass: cgroupEntries,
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
  const keys = [...new Set(passes.flatMap((p) => Object.keys(p[key] ?? {})))];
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
    if (k === 'starved') {
      out[k] = passes.some((p) => p[key]?.[k] === true);
      continue;
    }
    const values = passes
      .map((p) => p[key]?.[k])
      .filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (k === 'status' && passes.some((p) => p[key]?.[k] && p[key][k] !== 'measured')) {
      const nonMeasured = passes.find((p) => p[key]?.[k] && p[key][k] !== 'measured')[key][k];
      out[k] = nonMeasured;
      continue;
    }
    if (k === 'cpuMaxPct' || k === 'rssPeakBytes' || k === 'maxPauseMs') {
      out[k] = values.length ? Math.max(...values) : null;
      continue;
    }
    if (k === 'cpuAvgPct') {
      const weighted = passes
        .map((p) => {
          const val = p[key]?.[k];
          const cov = p.sampleCoverage;
          const durWeight =
            typeof cov?.expectedSpanMs === 'number' && cov.expectedSpanMs > 0
              ? cov.expectedSpanMs
              : typeof cov?.spanMs === 'number' && cov.spanMs > 0
                ? cov.spanMs
                : null;
          const w = durWeight ?? p[key]?.samples ?? p[key]?.sampleCount ?? 1;
          return typeof val === 'number' && Number.isFinite(val) && typeof w === 'number' && w > 0
            ? { val, w }
            : null;
        })
        .filter(Boolean);
      if (weighted.length > 0) {
        const totalW = weighted.reduce((s, item) => s + item.w, 0);
        out[k] = Math.round((weighted.reduce((s, item) => s + item.val * item.w, 0) / totalW) * 10) / 10;
        out.cpuAvgMinPct = Math.min(...weighted.map((item) => item.val));
        out.cpuAvgMaxPct = Math.max(...weighted.map((item) => item.val));
      } else {
        out[k] = null;
      }
      continue;
    }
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
