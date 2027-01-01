import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STORED_REPORT_SCHEMA } from '../../report/report-validation.js';
import { derivePublishable, withRecomputedPublishable } from '../../gates/publishable.js';
import { makePublishableConfig as makeConfig, multiFrameworkResults, resultsWithTimeouts } from './publishable-fixtures.js';

test('a single-run, single-concurrency-level run with socket timeouts is not publishable', () => {
  const config = makeConfig({ runs: 1, connections: [512], duration: '5s' });
  const results = resultsWithTimeouts(134);

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /run/i);
});

test('a compliant multi-run, multi-concurrency, zero-timeout run is publishable', () => {
  const config = makeConfig();
  const results = resultsWithTimeouts(0);

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, true);
  assert.equal(outcome.reason, null);
});

test('too few runs alone is disqualifying even with clean results', () => {
  const config = makeConfig({ runs: 1 });
  const results = resultsWithTimeouts(0);

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /run/i);
});

test('a single concurrency level alone is disqualifying even with clean results', () => {
  const config = makeConfig({ connections: [256] });
  const results = resultsWithTimeouts(0);

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /concurrency/i);
});

test('too short a duration alone is disqualifying even with clean results', () => {
  const config = makeConfig({ duration: '5s' });
  const results = resultsWithTimeouts(0);

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /duration/i);
});

test('any socket timeout in any cell disqualifies an otherwise-compliant run', () => {
  const config = makeConfig();
  const results = resultsWithTimeouts(1);

  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /timeout/i);
});

test('an explicit diagnostic-saturation flag forces non-publishable regardless of other criteria', () => {
  const config = makeConfig();
  const results = resultsWithTimeouts(0);

  const outcome = derivePublishable(config, results, { diagnosticSaturation: true });

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /diagnostic/i);
});

test('withRecomputedPublishable corrects a stale publishable:true stored on a non-compliant run', () => {
  const report = {
    schemaVersion: STORED_REPORT_SCHEMA,
    publishable: true,
    configuration: makeConfig({ runs: 1, connections: [512], duration: '5s' }),
    results: resultsWithTimeouts(134),
  };

  const corrected = withRecomputedPublishable(report);

  assert.equal(corrected.publishable, false);
  assert.match(corrected.publishableReason, /run/i);
});

test('withRecomputedPublishable leaves publishable:true intact for a genuinely compliant run', () => {
  const report = {
    schemaVersion: STORED_REPORT_SCHEMA,
    publishable: true,
    configuration: makeConfig(),
    results: resultsWithTimeouts(0),
  };

  const corrected = withRecomputedPublishable(report);

  assert.equal(corrected.publishable, true);
  assert.equal(corrected.publishableReason, null);
});

test('withRecomputedPublishable fails closed on a malformed report with no configuration/results', () => {
  const report = { publishable: true, runId: 'malformed' };
  const corrected = withRecomputedPublishable(report);

  assert.equal(corrected.publishable, false);
  assert.match(corrected.publishableReason, /malformed/i);
});

test('a fixed-order multi-framework run is rejected on position control', () => {
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: ['raw-node', 'nextrush-node'],
  }));
  const config = makeConfig({ positionControl: 'fixed', runs: 8, positionLog });
  const outcome = derivePublishable(config, multiFrameworkResults(0, 8));

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /position/i);
});

test('a multi-framework run with no recorded position control is rejected, not silently passed', () => {
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: repeat % 2 === 0 ? ['raw-node', 'nextrush-node'] : ['nextrush-node', 'raw-node'],
  }));
  const config = makeConfig({ runs: 8, positionLog });
  const outcome = derivePublishable(config, multiFrameworkResults(0, 8));

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /position/i);
});

test('a rotated balanced multi-framework run is not rejected on position control', () => {
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: repeat % 2 === 0 ? ['raw-node', 'nextrush-node'] : ['nextrush-node', 'raw-node'],
  }));
  const config = makeConfig({ positionControl: 'rotated', runs: 8, positionLog });
  const outcome = derivePublishable(config, multiFrameworkResults(0, 8));

  assert.equal(outcome.publishable, true);
  assert.equal(outcome.reason, null);
  assert.equal(outcome.positionBalance.balanced, true);
  assert.equal(outcome.evidenceStrength, 'confirmatory');
});

test('a rotated unbalanced multi-framework run is rejected even when positionControl is rotated', () => {
  const fws = ['raw-node', 'nextrush-node', 'fastify'];
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: fws.map((_, idx) => fws[(idx + repeat) % fws.length]),
  }));
  const config = makeConfig({ positionControl: 'rotated', runs: 8, frameworks: fws, positionLog });
  const results = {
    ...multiFrameworkResults(0, 8),
    fastify: multiFrameworkResults(0, 8)['raw-node'],
  };
  const outcome = derivePublishable(config, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /not balanced|position/i);
});

test('a single-framework run is exempt from the position-control criterion regardless of value', () => {
  const configFixed = makeConfig({ positionControl: 'fixed' });
  const outcomeFixed = derivePublishable(configFixed, resultsWithTimeouts(0));
  assert.equal(outcomeFixed.publishable, true);

  const configNone = makeConfig();
  const outcomeNone = derivePublishable(configNone, resultsWithTimeouts(0));
  assert.equal(outcomeNone.publishable, true);
});

test('a failed competitor framework blocks publishability even when another framework succeeded', () => {
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: repeat % 2 === 0 ? ['raw-node', 'fastify'] : ['fastify', 'raw-node'],
  }));
  const config = makeConfig({ positionControl: 'rotated', runs: 8, frameworks: ['raw-node', 'fastify'], positionLog });
  const results = {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: {
              stats: { mean: 10000, stddev: 50, min: 9950, max: 10050, cv: 0.5 },
              validRuns: 8,
              runs: Array.from({ length: 8 }, () => ({ rps: 10000, clientCpu: { busyPct: 30 }, errors: { timeout: 0 } })),
            },
          },
        },
      },
    },
    fastify: { error: 'failed to start' },
  };
  const outcome = derivePublishable(config, results);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /failed/i);
});

test('countSocketTimeouts correctly sums timeouts from an autocannon-shaped results tree (errors.timeout, singular)', () => {
  const config = makeConfig();
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: repeat % 2 === 0 ? ['raw-node', 'nextrush-node'] : ['nextrush-node', 'raw-node'],
  }));
  const results = {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: {
              stats: { mean: 10000, stddev: 50, min: 9950, max: 10050, cv: 0.5 },
              validRuns: 8,
              runs: Array.from({ length: 8 }, (_, i) => ({
                rps: 10000,
                clientCpu: { busyPct: 30 },
                errors: { total: i === 0 ? 3 : 0, timeout: i === 0 ? 3 : 0, nonOk: 0 },
              })),
            },
          },
        },
      },
    },
    'nextrush-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: {
              stats: { mean: 10000, stddev: 50, min: 9950, max: 10050, cv: 0.5 },
              validRuns: 8,
              runs: Array.from({ length: 8 }, () => ({
                rps: 10000,
                clientCpu: { busyPct: 30 },
                errors: { total: 0, timeout: 0, nonOk: 0 },
              })),
            },
          },
        },
      },
    },
  };

  const outcome = derivePublishable({ ...config, positionControl: 'rotated', runs: 8, positionLog }, results);

  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /timeout/i);
});

test('explicitly disabling warmup disqualifies publishability', () => {
  const results = resultsWithTimeouts(0);
  const noFwWarmup = derivePublishable(makeConfig({ warmupDuration: '0s' }), results);
  assert.equal(noFwWarmup.publishable, false);
  assert.match(noFwWarmup.reason, /warmup/i);

  const noScWarmup = derivePublishable(makeConfig({ scenarioWarmupDuration: '0s' }), results);
  assert.equal(noScWarmup.publishable, false);
  assert.match(noScWarmup.reason, /warmup/i);
});
