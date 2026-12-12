import { getScenario } from '../catalog/scenarios.js';
import {
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_STEAL_PCT,
  aggregateLatency,
  computeStats,
  filterValidRuns,
  partitionSaturatedRuns,
} from '../src/core/stats.js';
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
    async ({ serverPid, warmupFailures }) => {
      const session = { ...opts, serverPid };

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

export function mergePassResults(passResults, framework, frameworkId, clientPinned = false) {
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
      const { usable, saturatedExcluded, unrecordedExcluded } = partitionSaturatedRuns(
        valid,
        clientPinned,
        MAX_CLIENT_CPU_BUSY_PCT,
        MAX_STEAL_PCT
      );
      const measured = usable;
      const stats = computeStats(measured.map((r) => r.rps));
      const latency = aggregateLatency(measured);

      const warmup =
        passResults.map((p) => p.scenarios?.[scenarioId]?.concurrencyResults?.[conn]?.warmup).find(Boolean) ?? null;
      scenarioResults.concurrencyResults[conn] = {
        connections: Number(conn),
        warmup,
        runs: runResults,
        validRuns: usable.length,
        saturatedExcludedRuns: saturatedExcluded,
        unrecordedExcludedRuns: unrecordedExcluded,
        allSaturated: usable.length === 0 && valid.length > 0,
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
    resultsByFramework[id] = mergePassResults(
      passesByFramework[id],
      frameworksById[id],
      id,
      Boolean(opts.clientPinCores)
    );
  }

  if (opts.runId) cleanupWrkScripts(opts.runId);

  return { resultsByFramework, positionLog };
}
