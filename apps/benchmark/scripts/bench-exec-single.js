import {
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_STEAL_PCT,
  aggregateLatency,
  computeStats,
  filterValidRuns,
  partitionSaturatedRuns,
} from '../src/core/stats.js';
import { log, logResult, logStep } from '../src/core/logging.js';
import { sleep } from '../src/core/time.js';
import { warmupScenario } from '../src/measure/bench-exec.js';
import { measureRun, runFrameworkSession } from '../src/measure/measure-session.js';
import { connectionsForScenario } from '../src/measure/scenario-connections.js';

export async function benchmarkFramework(tool, framework, opts) {
  const { frameworkId, scenarios, connections, runs, profile, clientPinCores, runId, port } = opts;
  const results = { framework: framework.name, frameworkId, scenarios: {} };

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
          const runResults = [];

          for (let run = 0; run < runs; run++) {
            log(`    Run ${run + 1}/${runs}...`, 'dim');
            runResults.push(await measureRun(tool, scenario, conn, session));
            if (runs > 1 && run < runs - 1) await sleep(profile.pauseBetweenTestsMs);
          }

          const { valid, anyInvalid, allInvalid } = filterValidRuns(scenario, runResults);
          const { usable, saturatedExcluded, unrecordedExcluded } = partitionSaturatedRuns(
            valid,
            Boolean(clientPinCores),
            MAX_CLIENT_CPU_BUSY_PCT,
            MAX_STEAL_PCT
          );
          const measured = usable;
          const stats = computeStats(measured.map((r) => r.rps));
          const latency = aggregateLatency(measured);

          scenarioResults.concurrencyResults[conn] = {
            connections: conn,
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

          if (runs > 1) {
            logResult(
              '    Mean RPS',
              `${Math.round(stats.mean).toLocaleString()} ± ${Math.round(stats.stddev).toLocaleString()}`,
              `(CV: ${stats.cv}%)${anyInvalid ? ` ⚠ ${valid.length}/${runResults.length} valid` : ''}`
            );
          }
        }

        results.scenarios[scenario.id] = scenarioResults;
        if (scenario !== scenarios[scenarios.length - 1] && profile.pauseBetweenTestsMs > 0) {
          await sleep(profile.pauseBetweenTestsMs);
        }
      }
    },
    { warnOnStarved: true, cleanupScripts: true }
  );
}
