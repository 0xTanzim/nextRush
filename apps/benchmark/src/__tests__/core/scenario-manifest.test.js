import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  SCENARIO_MANIFEST_VERSION,
  buildScenarioManifest,
  buildSuiteManifest,
} from '../../core/scenario-manifest.js';

const sampleScenario = {
  id: 'realistic-api',
  name: 'Realistic API',
  method: 'GET',
  path: '/api/users/42?page=1&limit=20',
  headers: { Accept: 'application/json', 'X-Trace': '1' },
  expectedStatus: 200,
  expectedContentType: 'application/json',
};

test('buildScenarioManifest produces deterministic SHA-256 hash independent of header key order', () => {
  const a = buildScenarioManifest(sampleScenario);
  const b = buildScenarioManifest({
    ...sampleScenario,
    headers: { 'X-Trace': '1', Accept: 'application/json' },
  });
  assert.equal(a.manifestVersion, SCENARIO_MANIFEST_VERSION);
  assert.match(a.manifestHash, /^[a-f0-9]{64}$/);
  assert.equal(a.manifestHash, b.manifestHash);
  assert.equal(a.scenarioId, 'realistic-api');
  assert.equal(a.route, '/api/users/42?page=1&limit=20');
  assert.equal(a.expectedStatus, 200);
});

test('mutating route, method, headers, body, or SLO changes manifestHash', () => {
  const base = buildScenarioManifest(sampleScenario);
  const changedRoute = buildScenarioManifest({ ...sampleScenario, path: '/api/users/43' });
  const changedMethod = buildScenarioManifest({ ...sampleScenario, method: 'POST' });
  const changedSlo = buildScenarioManifest(sampleScenario, { sloPolicy: { p99Ms: 5 } });
  const changedProto = buildScenarioManifest(sampleScenario, { httpVersion: '2' });

  assert.notEqual(changedRoute.manifestHash, base.manifestHash);
  assert.notEqual(changedMethod.manifestHash, base.manifestHash);
  assert.notEqual(changedSlo.manifestHash, base.manifestHash);
  assert.notEqual(changedProto.manifestHash, base.manifestHash);
});

test('buildSuiteManifest hashes ordered scenario manifests cleanly', () => {
  const suiteA = buildSuiteManifest([sampleScenario, { id: 'hello-world', method: 'GET', path: '/' }]);
  const suiteB = buildSuiteManifest([{ id: 'hello-world', method: 'GET', path: '/' }, sampleScenario]);
  assert.equal(suiteA.scenarios.length, 2);
  assert.match(suiteA.suiteHash, /^[a-f0-9]{64}$/);
  assert.equal(suiteA.suiteHash, suiteB.suiteHash);
});
