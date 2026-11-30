/**
 * Smoke test: starts every framework server in batches and exercises every scenario.
 * Confirms no 404/500/empty-static surprises before a long benchmark run.
 */

import { FRAMEWORKS } from '../config/frameworks.js';
import { SCENARIOS } from '../config/scenarios.js';
import { mapConcurrent, pickPort, probeHttp, resolveFrameworkTargets } from './lib/http-probe.js';
import { log, logError, startServer, stopServer } from './utils.js';

const SMOKE_CONCURRENCY = 4;

async function smokeTestFramework(frameworkId) {
  const fw = FRAMEWORKS[frameworkId];
  if (!fw) throw new Error(`Unknown framework: ${frameworkId}`);

  const port = await pickPort();
  const runtime = fw.runtime ?? 'node';
  const handle = await startServer(fw.file, port, { runtime });

  try {
    const outcomes = await Promise.all(
      SCENARIOS.map(async (scenario) => {
        const res = await probeHttp(port, scenario);
        const statusOk = res.status === scenario.expectStatus;
        const bodyOk = scenario.id === 'static-file' ? res.body.length > 0 : true;
        return { scenario, status: res.status, ok: statusOk && bodyOk, emptyStatic: !bodyOk };
      })
    );

    const lines = [`\n  ╔══ ${frameworkId} (${runtime} @ :${port}) ══╗`];
    let passed = 0;
    for (const o of outcomes) {
      if (o.ok) {
        passed++;
        lines.push(`  ✓ ${o.scenario.name} (${o.scenario.method} ${o.scenario.path}) → ${o.status}`);
      } else {
        const detail = o.emptyStatic ? `${o.status} (empty static body!)` : `${o.status} (expected ${o.scenario.expectStatus})`;
        lines.push(`  ✗ ${o.scenario.name} (${o.scenario.method} ${o.scenario.path}) → ${detail}`);
      }
    }
    lines.push(`  Result: ${passed}/${SCENARIOS.length} passed`);
    return { frameworkId, lines, allPassed: passed === SCENARIOS.length };
  } finally {
    await stopServer(handle);
  }
}

async function main() {
  const targets = resolveFrameworkTargets(process.argv.slice(2), FRAMEWORKS, Object.keys(FRAMEWORKS));
  const results = await mapConcurrent(targets, SMOKE_CONCURRENCY, smokeTestFramework);
  let allPassed = true;
  for (const r of results) {
    for (const line of r.lines) log(line);
    if (!r.allPassed) allPassed = false;
  }
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  logError(err.message);
  process.exit(1);
});
