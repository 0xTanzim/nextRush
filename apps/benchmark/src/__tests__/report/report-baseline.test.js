import assert from 'node:assert/strict';
import { test } from 'node:test';

import { perScenarioSections } from '../../report/sections-per-scenario.js';
import { buildScoreboard } from '../../report/scoreboard.js';

function cell(rps) {
  return {
    connections: 0,
    runs: [{ errors: {} }],
    validRuns: 1,
    stats: { mean: rps, stddev: 10, min: rps, max: rps, cv: 1, values: [rps] },
    latency: { p50: '1.00ms', p99: '2.00ms' },
    invalid: false,
    allInvalid: false,
    summary: { rpsMean: rps, rpsStddev: 10, rpsMin: rps, rpsMax: rps, cv: 1 },
  };
}

function entry(id, name, rps) {
  return {
    framework: name,
    frameworkId: id,
    scenarios: {
      'hello-world': { scenario: 'Hello World', scenarioId: 'hello-world', concurrencyResults: { 64: cell(rps) } },
    },
  };
}

function report(frameworks) {
  return {
    runId: 'r',
    timestamp: '2026-01-01T00:00:00.000Z',
    profile: 'standard',
    publishable: false,
    tool: 'wrk',
    system: {},
    configuration: { duration: '10s', connections: [64], runs: 3, scenarios: ['hello-world'] },
    results: Object.fromEntries(frameworks.map(([id, name, rps]) => [id, entry(id, name, rps)])),
  };
}

test('FA4: a Bun run uses raw-bun as its baseline', () => {
  const scoreboard = buildScoreboard(
    report([
      ['raw-bun', 'Raw Bun', 50000],
      ['nextrush-bun', 'NextRush (Bun)', 45000],
      ['hono-bun', 'Hono (Bun)', 40000],
    ])
  );

  assert.equal(scoreboard.baselineId, 'raw-bun');
  assert.equal(scoreboard.baselineName, 'Raw Bun');
  assert.equal(scoreboard.overhead['hello-world'][64]['nextrush-bun'], 10);
  assert.equal(scoreboard.overhead['hello-world'][64]['hono-bun'], 20);
});

test('FA4: a Node run still uses raw-node as its baseline', () => {
  const scoreboard = buildScoreboard(
    report([
      ['raw-node', 'Raw Node.js', 30000],
      ['nextrush-node', 'NextRush v4', 27000],
    ])
  );

  assert.equal(scoreboard.baselineId, 'raw-node');
  assert.equal(scoreboard.baselineName, 'Raw Node.js');
  assert.equal(scoreboard.overhead['hello-world'][64]['nextrush-node'], 10);
});

test('FA4: a run with no baseline framework reports none instead of inventing one', () => {
  const scoreboard = buildScoreboard(
    report([
      ['nextrush-node', 'NextRush v4', 27000],
      ['hono', 'Hono', 25000],
    ])
  );

  assert.equal(scoreboard.baselineId, null);
  assert.equal(scoreboard.baselineName, null);
  assert.equal(scoreboard.overhead['hello-world'][64]['hono'], null);
});

test('FA4: the per-scenario table names the actual baseline in its column header', () => {
  const bunReport = buildScoreboard(
    report([
      ['raw-bun', 'Raw Bun', 50000],
      ['nextrush-bun', 'NextRush (Bun)', 45000],
    ])
  );
  const markdown = perScenarioSections(bunReport, { singleRun: false }).join('\n');

  assert.match(markdown, /vs Raw Bun/);
  assert.doesNotMatch(markdown, /vs Raw Node\.js/);
});
