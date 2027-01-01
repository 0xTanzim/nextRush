import assert from 'node:assert/strict';
import { test } from 'node:test';

import { generateArtifacts, generateMarkdownReport } from '../../../scripts/report-md.js';

function cell(rps, values) {
  return {
    runs: values.map(() => ({ errors: {} })),
    validRuns: values.length,
    stats: { mean: rps, stddev: 10, min: Math.min(...values), max: Math.max(...values), cv: 1, values },
    latency: { p50: '1.00ms', p99: '2.00ms' },
    invalid: false,
  };
}

function report(valuesFor) {
  const hello = (rps) => ({
    'hello-world': {
      scenario: 'Hello World',
      scenarioId: 'hello-world',
      concurrencyResults: { 64: cell(rps, valuesFor(rps)) },
    },
  });
  return {
    runId: 'ratio-run',
    timestamp: '2026-01-01T00:00:00.000Z',
    profile: 'standard',
    publishable: true,
    tool: 'wrk',
    system: {},
    configuration: {
      duration: '30s',
      connections: [64],
      runs: 3,
      scenarios: ['hello-world'],
      positionControl: 'rotated',
    },
    results: {
      'raw-node': { framework: 'Raw Node.js', frameworkId: 'raw-node', scenarios: hello(9000) },
      'nextrush-node': { framework: 'NextRush v4', frameworkId: 'nextrush-node', scenarios: hello(8000) },
      fastify: { framework: 'Fastify', frameworkId: 'fastify', scenarios: hello(6000) },
    },
  };
}

const MEDALS = /[🥇🥈🥉]/u;

test('no artifact carries medals or a points total', () => {
  const artifacts = generateArtifacts(report((rps) => [rps * 0.99, rps, rps * 1.01]));

  for (const [name, text] of Object.entries(artifacts)) {
    assert.doesNotMatch(text, MEDALS, `${name} contains a medal`);
    assert.doesNotMatch(text, /\bPts\b|maxPoints|points total|\bpoints\b/i, `${name} mentions points`);
  }
});

test('the report states the ratio to the baseline with its 95% interval', () => {
  const md = generateMarkdownReport(report((rps) => [rps * 0.99, rps, rps * 1.01]));
  const nextrush = md.split('\n').find((line) => line.includes('| NextRush v4') && line.includes('0.889'));

  assert.ok(nextrush, 'overall table must show the 0.889 ratio');
  assert.match(nextrush, /0\.8\d\d–0\.9\d\d/);
  assert.match(md, /\*\(baseline\)\*/);
});

test('a one-run report never claims a leader or an interval it cannot compute', () => {
  const md = generateMarkdownReport(report((rps) => [rps]));

  assert.match(md, /way tie at rank 1/);
  assert.match(md, /n\/a \(needs ≥2 runs per cell\)/);
  assert.doesNotMatch(md, /Overall \(like-for-like\): Raw/);
});

test('FA6: the report names a framework that beats its own raw baseline beyond its interval', () => {
  const faster = report((rps) => [rps * 0.99, rps, rps * 1.01]);
  faster.results['nextrush-node'].scenarios['hello-world'].concurrencyResults[64] = cell(12000, [11900, 12000, 12100]);

  const md = generateMarkdownReport(faster);

  assert.match(md, /### Frameworks above their own baseline/);
  assert.match(md, /NextRush v4.*Hello World.*64c/s);
  assert.match(md, /should not outrun the runtime it is built on/);
  assert.doesNotMatch(generateMarkdownReport(report((rps) => [rps * 0.99, rps, rps * 1.01])), /above their own baseline/);
});
