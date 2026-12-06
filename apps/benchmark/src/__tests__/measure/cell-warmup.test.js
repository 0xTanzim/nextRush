import assert from 'node:assert/strict';
import { test } from 'node:test';

import { estimateRuntime } from '../../cli/benchmark-config.js';
import { mergePassResults } from '../../../scripts/bench-rotation.js';
import { warmupScenario } from '../../measure/bench-exec.js';
import { DRIVER_REGISTRY, registerDriver } from '../../drivers/index.js';

function fakeDriver() {
  const calls = [];
  registerDriver({
    id: 'fake-warmup',
    isAvailable: () => true,
    getVersion: () => 'test',
    async run(opts) {
      calls.push(opts);
      return { rps: 1 };
    },
  }, { replace: true });
  return calls;
}

const scenario = { id: 'hello-world', name: 'Hello', path: '/', method: 'GET' };

test('warmupScenario warms at the concurrency of the cell it precedes', async () => {
  const calls = fakeDriver();
  const outcome = await warmupScenario('fake-warmup', scenario, '1s', 4000, 'run', [], null, { connections: 256 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].connections, 256);
  assert.deepEqual(outcome, { connections: 256, duration: '1s' });
});

test('warmupScenario never warms a capped scenario above its cap', async () => {
  const calls = fakeDriver();
  const outcome = await warmupScenario('fake-warmup', { ...scenario, maxConnections: 32 }, '1s', 4000, 'run', [], null, { connections: 256 });
  assert.equal(calls[0].connections, 32);
  assert.equal(outcome.connections, 32);
});

test('warmupScenario reports that nothing was warmed when the duration is zero', async () => {
  const calls = fakeDriver();
  assert.equal(await warmupScenario('fake-warmup', scenario, '0s', 4000, 'run', [], null, { connections: 64 }), null);
  assert.equal(calls.length, 0);
});

test('without an explicit concurrency the legacy warmup concurrency is kept', async () => {
  const calls = fakeDriver();
  await warmupScenario('fake-warmup', scenario, '1s', 4000, 'run', [], null);
  assert.equal(calls[0].connections, 10);
});

test('rotation keeps each cell\'s warmup record when it merges passes', () => {
  const pass = (rps) => ({
    framework: 'X',
    scenarios: {
      'hello-world': {
        scenario: 'Hello',
        scenarioId: 'hello-world',
        concurrencyResults: {
          64: { connections: 64, warmup: { connections: 64, duration: '1s' }, run: { rps, latency: {}, errors: {}, requests: 10 } },
          256: { connections: 256, warmup: { connections: 256, duration: '1s' }, run: { rps, latency: {}, errors: {}, requests: 10 } },
        },
      },
    },
  });
  const merged = mergePassResults([pass(100), pass(110)], { name: 'X' }, 'x');
  const cells = merged.scenarios['hello-world'].concurrencyResults;
  assert.deepEqual(cells[64].warmup, { connections: 64, duration: '1s' });
  assert.deepEqual(cells[256].warmup, { connections: 256, duration: '1s' });
});

test('the runtime estimate charges one scenario warmup per cell, not per scenario', () => {
  const profile = { duration: '10s', warmupDuration: '0s', scenarioWarmupDuration: '2s', pauseBetweenTestsMs: 0, cooldownMs: 0 };
  const scenarios = [{ id: 'a' }, { id: 'b' }];
  const oneLevel = estimateRuntime({ effectiveProfile: profile, scenarios, connections: [64], frameworkCount: 1, runs: 1 });
  const twoLevels = estimateRuntime({ effectiveProfile: profile, scenarios, connections: [64, 256], frameworkCount: 1, runs: 1 });
  assert.equal(oneLevel.warmupSec, 2 * 2);
  assert.equal(oneLevel.measureSec, 2 * 10);
  assert.equal(twoLevels.warmupSec, 4 * 2);
  assert.equal(twoLevels.measureSec, 4 * 10);
});

test.after(() => {
  delete DRIVER_REGISTRY['fake-warmup'];
});
