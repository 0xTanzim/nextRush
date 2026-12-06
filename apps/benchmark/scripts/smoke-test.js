import { FRAMEWORKS } from '../catalog/frameworks.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { mapConcurrent, pickPort, probeHttp, resolveFrameworkTargets } from '../src/exec/http-probe.js';
import { log, logError } from '../src/core/logging.js';
import { runtimeOf } from '../src/exec/runtimes.js';
import { startServer, stopServer } from '../src/exec/server.js';

const SMOKE_CONCURRENCY = 4;

async function smokeTestFramework(frameworkId) {
  const fw = FRAMEWORKS[frameworkId];
  if (!fw) throw new Error(`Unknown framework: ${frameworkId}`);

  const port = await pickPort();
  const runtime = runtimeOf(fw);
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
