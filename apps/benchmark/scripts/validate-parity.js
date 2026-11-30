/**
 * Cross-framework parity check (run before benchmarks).
 *
 * Boots each server on an ephemeral port and verifies every scenario matches:
 * status, response body (after normalizing dynamic fields on POST), content
 * type, framing, full response header set, and OS TCP accept-queue backlog.
 * When a comparison spans multiple runtimes (Node + Bun), application-level
 * headers/bodies/framing are verified across all servers while transport-level
 * headers (`connection`, `keep-alive`) and accept-queue backlog are verified
 * within each runtime group and disclosed when mixed.
 *
 * Diagnostic-only routes (such as `nextrush-v4`'s `/__elu-sample`) are NOT
 * probed here; they are outside the benchmark scenario matrix.
 */

import { pathToFileURL } from 'node:url';

import { DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../config/frameworks.js';
import { SCENARIOS } from '../config/scenarios.js';
import { mapConcurrent, pickPort, probeHttp, resolveFrameworkTargets } from './lib/http-probe.js';
import {
  checkBacklogParity,
  checkFramingParity,
  checkHeaderSetParity,
  checkRequestBodyFidelity,
  normalizeContentType,
  readListenBacklog,
} from './lib/parity.js';
import { log, logError, logHeader, logStep, startServer, stopServer } from './utils.js';

const PROBE_CONCURRENCY = 4;

function normalizeBody(scenario, text) {
  if (scenario.id === 'post-json') {
    const parsed = JSON.parse(text);
    if (parsed?.user) {
      parsed.user = { ...parsed.user, id: '<id>', createdAt: '<ts>' };
    }
    return JSON.stringify(parsed);
  }
  return text;
}

async function probeFramework(id) {
  const fw = FRAMEWORKS[id];
  if (!fw) throw new Error(`Unknown framework: ${id}. Available: ${Object.keys(FRAMEWORKS).join(', ')}`);

  logStep(`Probing ${fw.name}...`);
  const port = await pickPort();
  const handle = await startServer(fw.file, port, { runtime: fw.runtime ?? 'node' });
  try {
    const backlog = readListenBacklog(port);
    const entries = await Promise.all(
      SCENARIOS.map(async (scenario) => [scenario.id, await probeHttp(port, scenario)])
    );
    return { responses: Object.fromEntries(entries), backlog, runtime: fw.runtime ?? 'node' };
  } finally {
    await stopServer(handle);
  }
}

/**
 * Run the parity check for `frameworkIds` without touching process exit code.
 * @returns {Promise<{ ok: boolean, failures: string[], backlog: number | null, mixedRuntimes?: boolean }>}
 */
export async function runParityCheck(frameworkIds = DEFAULT_FRAMEWORKS) {
  const probed = {};
  const backlogs = {};
  const runtimeById = {};
  const failures = [];

  const results = await mapConcurrent(frameworkIds, PROBE_CONCURRENCY, async (id) => {
    const res = await probeFramework(id);
    return { id, ...res };
  });

  for (const { id, responses, backlog, runtime } of results) {
    probed[id] = responses;
    backlogs[id] = backlog;
    runtimeById[id] = runtime;
  }

  const refId = frameworkIds[0];
  const distinctRuntimes = new Set(Object.values(runtimeById));
  const mixedRuntimes = distinctRuntimes.size > 1;

  for (const scenario of SCENARIOS) {
    const ref = probed[refId][scenario.id];
    const refBody = scenario.identicalOutput ? normalizeBody(scenario, ref.body) : null;
    const refType = normalizeContentType(ref.headers['content-type']);

    for (const id of frameworkIds) {
      const res = probed[id][scenario.id];
      if (res.status !== scenario.expectStatus) {
        failures.push(`${id} · ${scenario.id}: status ${res.status} (expected ${scenario.expectStatus})`);
      }

      failures.push(...checkRequestBodyFidelity(scenario, res.body));

      if (!scenario.identicalOutput) continue;

      const body = normalizeBody(scenario, res.body);
      if (body !== refBody) {
        failures.push(`${id} · ${scenario.id}: body differs from ${refId}\n    ${id}: ${body}\n    ref: ${refBody}`);
      }

      const type = normalizeContentType(res.headers['content-type']);
      if (type !== refType) {
        failures.push(`${id} · ${scenario.id}: Content-Type "${type}" != "${refType}"`);
      }
    }

    if (scenario.identicalOutput) {
      const headersById = Object.fromEntries(frameworkIds.map((id) => [id, probed[id][scenario.id].headers]));
      failures.push(
        ...checkFramingParity(headersById, {
          skip: scenario.expectStatus === 204,
          strictLength: !scenario.variableLength,
        })
      );
      failures.push(
        ...checkHeaderSetParity(headersById, {
          strictLength: !scenario.variableLength,
          runtimeById,
        })
      );
    }
  }

  failures.push(...checkBacklogParity(backlogs, { runtimeById }));

  const firstBacklog = Object.values(backlogs).find((b) => typeof b === 'number') ?? null;
  return { ok: failures.length === 0, failures, backlog: firstBacklog, backlogs, mixedRuntimes, runtimeById };
}

async function main() {
  logHeader('Parity Validation');
  const ids = resolveFrameworkTargets(process.argv.slice(2), FRAMEWORKS, DEFAULT_FRAMEWORKS);
  const result = await runParityCheck(ids);

  if (!result.ok) {
    logError(`Parity FAILED with ${result.failures.length} mismatch(es):`);
    for (const f of result.failures) log(`  ✗ ${f}`, 'red');
    process.exit(1);
  }

  log('');
  log(`✓ Parity OK — ${ids.length} servers agree on application bodies, content types, statuses, and headers.`, 'green');
  const backlogSummary = Object.entries(result.backlogs)
    .map(([id, b]) => `${id}=${b ?? 'unknown'}`)
    .join(', ');
  if (result.mixedRuntimes) {
    log(`  Mixed-runtime transport note (validated within each runtime): ${backlogSummary}`, 'dim');
  } else {
    log(`  Accept-queue backlog equal across all servers: ${backlogSummary}`, 'dim');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    logError(err.message);
    process.exit(1);
  });
}
