import { pathToFileURL } from 'node:url';

import { PORT } from '../catalog/constants.js';
import { wireDisclosedIds } from '../catalog/deviations.js';
import { DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../catalog/frameworks.js';
import { SCENARIOS } from '../catalog/scenarios.js';
import { mapConcurrent, pickPort, probeChunkedJson, probeHttp, resolveFrameworkTargets } from '../src/exec/http-probe.js';
import {
  checkBacklogParity,
  checkDeclaredResponse,
  checkMultibyteFidelity,
  checkFramingParity,
  checkHeaderSetParity,
  checkRequestBodyFidelity,
  checkWireSizeParity,
  MULTIBYTE_BODY,
  normalizeContentType,
  normalizeVolatile,
  readListenBacklog,
} from '../src/measure/parity.js';
import { log, logError, logHeader, logStep } from '../src/core/logging.js';
import { runtimeOf } from '../src/exec/runtimes.js';
import { startServer, stopServer } from '../src/exec/server.js';

const PROBE_CONCURRENCY = 4;

async function callRemoteAgent(path, payload) {
  const baseUrl = process.env.REMOTE_AGENT_URL?.trim();
  const token = process.env.NB_AGENT_TOKEN?.trim() || '';
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'x-nb-token': token } : {}),
    },
    body: JSON.stringify(payload ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.message || `Remote agent ${path} failed (${res.status})`);
  }
  return data;
}

async function probeFramework(id) {
  const fw = FRAMEWORKS[id];
  if (!fw) throw new Error(`Unknown framework: ${id}. Available: ${Object.keys(FRAMEWORKS).join(', ')}`);

  logStep(`Probing ${fw.name}...`);
  const remoteAgentUrl = process.env.REMOTE_AGENT_URL?.trim();
  if (remoteAgentUrl) {
    const host = process.env.TARGET_HOST?.trim() || '127.0.0.1';
    const port = PORT;
    const started = await callRemoteAgent('/start', { frameworkId: id, port });
    try {
      const entries = await Promise.all(
        SCENARIOS.map(async (scenario) => [scenario.id, await probeHttp(port, scenario, { host })])
      );
      const multibyte = await probeChunkedJson(port, '/users', MULTIBYTE_BODY, { host });
      return { responses: Object.fromEntries(entries), multibyte, backlog: started.backlog ?? null, runtime: runtimeOf(fw) };
    } finally {
      await callRemoteAgent('/stop', {});
    }
  }

  const port = await pickPort();
  const handle = await startServer(fw.file, port, { runtime: runtimeOf(fw) });
  try {
    const backlog = readListenBacklog(port);
    const entries = await Promise.all(
      SCENARIOS.map(async (scenario) => [scenario.id, await probeHttp(port, scenario)])
    );
    const multibyte = await probeChunkedJson(port, '/users', MULTIBYTE_BODY);
    return { responses: Object.fromEntries(entries), multibyte, backlog, runtime: runtimeOf(fw) };
  } finally {
    await stopServer(handle);
  }
}

export async function runParityCheck(frameworkIds = DEFAULT_FRAMEWORKS) {
  const probed = {};
  const backlogs = {};
  const runtimeById = {};
  const failures = [];

  const concurrency = process.env.REMOTE_AGENT_URL?.trim() ? 1 : PROBE_CONCURRENCY;
  const results = await mapConcurrent(frameworkIds, concurrency, async (id) => {
    const res = await probeFramework(id);
    return { id, ...res };
  });

  for (const { id, responses, multibyte, backlog, runtime } of results) {
    probed[id] = responses;
    failures.push(...checkMultibyteFidelity(id, multibyte));
    backlogs[id] = backlog;
    runtimeById[id] = runtime;
  }

  const refId = frameworkIds[0];
  const distinctRuntimes = new Set(Object.values(runtimeById));
  const mixedRuntimes = distinctRuntimes.size > 1;

  for (const scenario of SCENARIOS) {
    const ref = probed[refId][scenario.id];
    const refBody = scenario.identicalOutput ? normalizeVolatile(scenario, ref.body) : null;
    const refType = normalizeContentType(ref.headers['content-type']);

    for (const id of frameworkIds) {
      const res = probed[id][scenario.id];
      if (res.status !== scenario.expectStatus) {
        failures.push(`${id} · ${scenario.id}: status ${res.status} (expected ${scenario.expectStatus})`);
      }

      failures.push(...checkRequestBodyFidelity(scenario, res.body));
      failures.push(...checkDeclaredResponse(id, scenario, res));

      if (!scenario.identicalOutput) continue;

      const body = normalizeVolatile(scenario, res.body);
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
        ...checkWireSizeParity(headersById, { disclosed: wireDisclosedIds(), runtimeById }).map(
          (problem) => `${scenario.id}: ${problem}`
        )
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
