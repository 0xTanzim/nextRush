#!/usr/bin/env node

/**
 * Smoke test — verifies every server responds correctly to every scenario
 * across Node and Bun runtimes using ProcessSupervisor + ephemeral ports.
 *
 * Usage:
 *   node scripts/smoke-test.js              # all Node + Bun servers
 *   node scripts/smoke-test.js nextrush-v4  # one server
 */

import { LISTEN_HOST } from '../config/constants.js';
import { BUN_FRAMEWORKS, DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../config/frameworks.js';
import { SCENARIOS } from '../config/scenarios.js';
import { MIDDLEWARE_HEADERS } from '../servers/_shared/payloads.js';
import { getFreePort } from './lib/process-supervisor.js';
import { startServer, stopServer } from './lib/server.js';

const filterServer = process.argv[2];

async function checkEndpoint(baseUrl, scenario) {
  const opts = { method: scenario.method };
  if (scenario.body) {
    opts.body = scenario.body;
    opts.headers = scenario.headers || { 'Content-Type': 'application/json' };
  }
  const res = await fetch(`${baseUrl}${scenario.path}`, opts);

  const statusOk = res.status === scenario.expectStatus;
  let detail = `→ ${res.status}`;
  let ok = statusOk;

  if (scenario.id === 'middleware-stack' && statusOk) {
    const missing = MIDDLEWARE_HEADERS.filter((h) => res.headers.get(h.name) === null).map((h) => h.name);
    if (missing.length) {
      ok = false;
      detail += ` (missing headers: ${missing.join(', ')})`;
    }
  }
  if (!statusOk) detail += ` (expected ${scenario.expectStatus})`;
  return { ok, detail };
}

async function testServer(id) {
  const server = FRAMEWORKS[id];
  const port = await getFreePort(LISTEN_HOST);
  const baseUrl = `http://${LISTEN_HOST}:${port}`;
  console.log(`\n  ╔══ ${id} (${server.runtime ?? 'node'} @ :${port}) ══╗`);

  let handle;
  try {
    handle = await startServer(server.file, port, { runtime: server.runtime ?? 'node' });
  } catch (err) {
    console.log(`  ✗ Failed to start (${id}): ${err.message}`);
    return false;
  }

  let passed = 0;
  let failed = 0;
  try {
    for (const scenario of SCENARIOS) {
      try {
        const { ok, detail } = await checkEndpoint(baseUrl, scenario);
        console.log(`  ${ok ? '✓' : '✗'} ${scenario.name} (${scenario.method} ${scenario.path}) ${detail}`);
        ok ? passed++ : failed++;
      } catch (err) {
        console.log(`  ✗ ${scenario.name} (${scenario.method} ${scenario.path}) → ERROR: ${err.message}`);
        failed++;
      }
    }
  } finally {
    await stopServer(handle);
  }

  console.log(`  Result: ${passed}/${passed + failed} passed`);
  return failed === 0;
}

async function main() {
  const allTargets = [...DEFAULT_FRAMEWORKS, ...BUN_FRAMEWORKS];
  const targets = filterServer ? [filterServer] : allTargets;
  for (const id of targets) {
    if (!FRAMEWORKS[id]) {
      console.error(`Unknown server: ${id}. Available: ${Object.keys(FRAMEWORKS).join(', ')}`);
      process.exit(1);
    }
  }

  let allPassed = true;
  for (const id of targets) {
    const ok = await testServer(id);
    if (!ok) allPassed = false;
  }
  process.exit(allPassed ? 0 : 1);
}

main();
