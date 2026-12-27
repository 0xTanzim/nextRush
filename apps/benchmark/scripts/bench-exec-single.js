import { aggregateLatency, computeStats, filterValidRuns } from '../src/core/stats.js';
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
    async ({ serverPid, serverStarttime, warmupFailures, telemetry }) => {
      const session = { ...opts, serverPid, serverStarttime, telemetry };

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
          const stats = allInvalid ? null : computeStats(valid.map((r) => r.rps));
          const latency = allInvalid ? { p50: 'N/A', p99: 'N/A' } : aggregateLatency(valid);

          scenarioResults.concurrencyResults[conn] = {
            connections: conn,
            warmup,
            runs: runResults,
            validRuns: valid.length,
            stats,
            latency,
            invalid: anyInvalid,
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

          if (runs > 1 && stats) {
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
