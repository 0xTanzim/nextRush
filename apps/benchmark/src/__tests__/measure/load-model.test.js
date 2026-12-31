import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DRIVER_REGISTRY } from '../../drivers/index.js';
import { buildOhaArgs } from '../../drivers/oha.js';
import { loadModelFor } from '../../measure/load-model.js';
import { derivePublishable } from '../../gates/publishable.js';
import { parseRateOverride } from '../../cli/run-options.js';
import { resolveRunInvocation } from '../../cli/run-plan.js';
import { generateMarkdownReport } from '../../../scripts/report-md.js';
import { makePublishableConfig } from '../gates/publishable-fixtures.js';

const base = { connections: 64, threads: 2, duration: '10s', method: 'GET', headers: {}, url: 'http://127.0.0.1:3000/' };

test('FA5: oha without a rate is closed-loop, waits for in-flight requests (-w), and gets no rate or correction flag', () => {
  const args = buildOhaArgs(base);
  assert.ok(args.includes('-w'));
  assert.ok(!args.includes('-q'));
  assert.ok(!args.includes('--latency-correction'));
});

test('FA5: oha with a rate sends the offered load and corrects coordinated omission', () => {
  const args = buildOhaArgs({ ...base, rate: 750 });
  assert.equal(args[args.indexOf('-q') + 1], '750');
  assert.ok(args.includes('--latency-correction'));
});

test('FA5: registered drivers declare accurate default loadModel (wrk2 is always open-loop)', () => {
  for (const [id, driver] of Object.entries(DRIVER_REGISTRY)) {
    const expected = id === 'wrk2' ? 'open-loop' : 'closed-loop';
    assert.equal(driver.loadModel, expected, id);
  }
  assert.deepEqual(loadModelFor('wrk', null), {
    kind: 'closed-loop',
    offeredRate: null,
    coordinatedOmissionCorrected: false,
  });
  assert.deepEqual(loadModelFor('oha', 500), {
    kind: 'open-loop',
    offeredRate: 500,
    coordinatedOmissionCorrected: true,
  });
  assert.equal(loadModelFor('oha', null).kind, 'closed-loop');
});

test('FA5: --rate accepts a positive integer and rejects everything else with a fix', () => {
  assert.equal(parseRateOverride('500'), 500);
  assert.equal(parseRateOverride(undefined), null);
  for (const bad of ['0', '-5', '1.5', 'fast', '1e3']) {
    assert.throws(
      () => parseRateOverride(bad),
      (error) => error.code === 'E_INVALID_RATE' && /requests per second/.test(error.fix),
      bad
    );
  }
});

test('FA5: --rate needs oha, because only oha can pace requests and correct for omission', () => {
  assert.throws(
    () => resolveRunInvocation({ rate: '500', tool: 'wrk' }),
    (error) => error.code === 'E_RATE_NEEDS_OHA' && /--tool oha/.test(error.fix)
  );
  assert.equal(resolveRunInvocation({ rate: '500', tool: 'oha' }).rate, 500);
  assert.equal(resolveRunInvocation({ tool: 'oha' }).rate, null);
});

test('FA5: --publish refuses --rate', () => {
  assert.throws(
    () => resolveRunInvocation({ publish: true, rate: '500', tool: 'oha' }),
    (error) => error.code === 'E_PUBLISH_OVERRIDE' && /--rate/.test(error.message)
  );
});

test('FA5: a rate-limited run measures latency at a fixed load, so it is never publishable throughput', () => {
  const config = makePublishableConfig({ runs: 4, duration: '30s', positionControl: 'rotated' });
  const results = { a: { scenarios: {} }, b: { scenarios: {} } };

  const open = derivePublishable({ ...config, offeredRate: 500 }, results);
  assert.equal(open.publishable, false);
  assert.match(open.reason, /rate-limited/);
});

function report(configuration) {
  const cell = (rps) => ({
    runs: [{ errors: {} }],
    validRuns: 3,
    stats: { mean: rps, stddev: 10, min: rps, max: rps, cv: 1, values: [rps - 1, rps, rps + 1] },
    latency: { p50: '1.00ms', p99: '2.00ms' },
    invalid: false,
  });
  const fw = (id, rps) => ({
    framework: id,
    frameworkId: id,
    scenarios: { 'hello-world': { scenario: 'Hello World', scenarioId: 'hello-world', concurrencyResults: { 64: cell(rps) } } },
  });
  return {
    runId: 'r',
    timestamp: '2026-01-01T00:00:00.000Z',
    profile: 'standard',
    publishable: false,
    tool: 'wrk',
    system: {},
    configuration: { connections: [64], runs: 3, scenarios: ['hello-world'], positionControl: 'rotated', ...configuration },
    results: { 'raw-node': fw('raw-node', 9000), 'nextrush-node': fw('nextrush-node', 8000) },
  };
}

test('FA5: the report says latency is closed-loop and what that hides', () => {
  const md = generateMarkdownReport(report({ loadModel: loadModelFor('wrk', null) }));

  assert.match(md, /\*\*Load model:\*\* closed-loop/);
  assert.match(md, /coordinated omission/);
  assert.match(md, /median of each run's percentile, not a merged histogram/);
});

test('FA5: an open-loop run states the offered rate and that latency is corrected', () => {
  const md = generateMarkdownReport(report({ loadModel: loadModelFor('oha', 750) }));

  assert.match(md, /\*\*Load model:\*\* open-loop at 750 requests\/s offered/);
  assert.match(md, /corrected for coordinated omission/);
  assert.doesNotMatch(md, /hides queueing delay/);
});

test('FA5: a report with no recorded load model does not assume one', () => {
  assert.match(generateMarkdownReport(report({})), /\*\*Load model:\*\* not recorded/);
});

test('FA5: the methodology no longer calls every non-wrk driver Node-based', () => {
  const md = generateMarkdownReport({ ...report({}), tool: 'oha' });
  assert.doesNotMatch(md, /Node\.js-based, shares the runtime/);
});
