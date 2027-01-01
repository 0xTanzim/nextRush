import assert from 'node:assert/strict';
import { test } from 'node:test';

import { COMPARE_SCHEMA, compareRuns } from '../../gates/compare-runs.js';
import { STORED_REPORT_SCHEMA } from '../../report/report-validation.js';

function cell(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    runs: values.map(() => ({ errors: {} })),
    validRuns: values.length,
    stats: { mean, stddev: 10, min: Math.min(...values), max: Math.max(...values), cv: 1, values },
    latency: { p50: '1ms', p99: '2ms' },
    invalid: false,
  };
}

function report(cells, { tool = 'wrk', cpuModel = 'CPU A', nodeVersion = 'v26.12.1', runId = 'r' } = {}) {
  const results = {};
  for (const [fwId, scenarios] of Object.entries(cells)) {
    results[fwId] = {
      framework: fwId,
      frameworkId: fwId,
      scenarios: Object.fromEntries(
        Object.entries(scenarios).map(([scenarioId, conns]) => [
          scenarioId,
          {
            scenario: scenarioId,
            scenarioId,
            concurrencyResults: Object.fromEntries(
              Object.entries(conns).map(([conn, values]) => [conn, cell(values)])
            ),
          },
        ])
      ),
    };
  }
  return {
    schemaVersion: STORED_REPORT_SCHEMA,
    runId,
    timestamp: '2026-01-01T00:00:00.000Z',
    profile: 'standard',
    publishable: false,
    tool,
    system: {
      platform: 'linux',
      arch: 'x64',
      kernelVersion: '6.17.0',
      cpuModel,
      cpuCores: 8,
      nodeVersion,
      toolVersion: 'wrk 4.2.0',
      physicalCoreGroups: [[0, 1], [2, 3]],
      allowedCpuSet: [0, 1, 2, 3],
    },
    configuration: {
      duration: '30s',
      connections: [64],
      threads: 2,
      runs: 3,
      pinCores: '0,1',
      clientPinCores: '2,3',
      placementStrength: 'cgroup_contained',
      environmentStart: { governors: ['performance'], turboDisabled: false },
      buildFreshness: { fingerprint: 'dist-fp' },
      suiteManifest: { suiteHash: 'suite-hash' },
      scenarios: ['hello-world'],
      positionControl: 'rotated',
    },
    results,
  };
}

const find = (result, fw, scenario, conn) =>
  result.cells.find((c) => c.framework === fw && c.scenario === scenario && c.connections === conn);

test('a clearly faster run is "faster", a clearly slower one is "slower", noise is a "tie"', () => {
  const a = report({
    'nextrush-node': {
      'hello-world': { 64: [99, 100, 101] },
      'json-serialize': { 64: [99, 100, 101] },
      'route-params': { 64: [80, 100, 120] },
    },
  });
  const b = report({
    'nextrush-node': {
      'hello-world': { 64: [119, 120, 121] },
      'json-serialize': { 64: [79, 80, 81] },
      'route-params': { 64: [85, 102, 118] },
    },
  });

  const result = compareRuns(a, b);

  assert.equal(result.schema, COMPARE_SCHEMA);
  assert.equal(find(result, 'nextrush-node', 'hello-world', 64).verdict, 'faster');
  assert.equal(find(result, 'nextrush-node', 'json-serialize', 64).verdict, 'slower');
  assert.equal(find(result, 'nextrush-node', 'route-params', 64).verdict, 'tie');
  assert.deepEqual(result.summary, {
    faster: 1,
    slower: 1,
    tie: 1,
    unresolved: 0,
    invalid: 0,
    onlyInA: 0,
    onlyInB: 0,
  });
});

test('the ratio is B over A, with a 95% interval around it', () => {
  const a = report({ fastify: { 'hello-world': { 64: [99, 100, 101] } } });
  const b = report({ fastify: { 'hello-world': { 64: [119, 120, 121] } } });
  const c = find(compareRuns(a, b), 'fastify', 'hello-world', 64);

  assert.ok(Math.abs(c.ratio - 1.2) < 1e-9);
  assert.ok(c.lo < c.ratio && c.ratio < c.hi);
  assert.equal(c.a.rps, 100);
  assert.equal(c.b.rps, 120);
});

test('a cell with fewer than two runs on either side is "unresolved", never a verdict', () => {
  const a = report({ fastify: { 'hello-world': { 64: [100] } } });
  const b = report({ fastify: { 'hello-world': { 64: [150, 151, 149] } } });
  const c = find(compareRuns(a, b), 'fastify', 'hello-world', 64);

  assert.equal(c.verdict, 'unresolved');
  assert.equal(c.lo, null);
  assert.equal(c.hi, null);
});

test('cells in only one run are counted, not compared', () => {
  const a = report({
    fastify: { 'hello-world': { 64: [99, 100, 101] } },
    koa: { 'hello-world': { 64: [99, 100, 101] } },
  });
  const b = report({
    fastify: { 'hello-world': { 64: [99, 100, 101] } },
    hono: { 'hello-world': { 64: [99, 100, 101] } },
  });
  const result = compareRuns(a, b);

  assert.equal(result.cells.length, 1);
  assert.equal(result.summary.onlyInA, 1);
  assert.equal(result.summary.onlyInB, 1);
});

test('an invalid cell on either side is reported as invalid, not compared', () => {
  const a = report({ fastify: { 'hello-world': { 64: [99, 100, 101] } } });
  const b = report({ fastify: { 'hello-world': { 64: [99, 100, 101] } } });
  b.results.fastify.scenarios['hello-world'].concurrencyResults[64].invalid = true;

  const result = compareRuns(a, b);
  assert.equal(find(result, 'fastify', 'hello-world', 64).verdict, 'invalid');
  assert.equal(result.summary.invalid, 1);
});

test('differences that make the comparison unfair are listed as caveats', () => {
  const a = report({ fastify: { 'hello-world': { 64: [99, 100, 101] } } }, { tool: 'wrk', cpuModel: 'CPU A', runId: 'a' });
  const b = report(
    { fastify: { 'hello-world': { 64: [99, 100, 101] } } },
    { tool: 'oha', cpuModel: 'CPU B', nodeVersion: 'v25.0.0', runId: 'b' }
  );
  const result = compareRuns(a, b);

  const text = result.caveats.join('\n');
  assert.equal(result.comparisonVerdict, 'INCOMPARABLE');
  assert.match(text, /tool \(value_mismatch\)/);
  assert.match(text, /cpuModel \(value_mismatch\)/);
  assert.match(text, /nodeVersion \(value_mismatch\)/);
  assert.deepEqual(compareRuns(a, a).caveats, []);
});

test('the comparison is deterministic', () => {
  const a = report({ fastify: { 'hello-world': { 64: [90, 100, 110] } } });
  const b = report({ fastify: { 'hello-world': { 64: [95, 105, 115] } } });

  assert.deepEqual(compareRuns(a, b), compareRuns(a, b));
});
