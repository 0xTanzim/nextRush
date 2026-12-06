import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { BUN_FRAMEWORKS, DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../../../catalog/frameworks.js';
import { FRAMEWORK_DEVIATIONS } from '../../../catalog/deviations.js';
import { PROFILES } from '../../../catalog/profiles.js';
import { SCENARIOS } from '../../../catalog/scenarios.js';
import { IDIOMATIC_SCENARIOS } from '../../../catalog/work-manifest.js';
import { SERVERS_DIR } from '../../core/paths.js';
import { RUNTIME_REGISTRY, runtimeOf } from '../../exec/runtimes.js';

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'QUERY']);

test('every framework has the fields the harness reads and a server file that exists', () => {
  for (const [id, framework] of Object.entries(FRAMEWORKS)) {
    for (const field of ['name', 'file', 'description']) {
      assert.equal(typeof framework[field], 'string', `${id}.${field}`);
      assert.notEqual(framework[field], '', `${id}.${field}`);
    }
    assert.ok(existsSync(join(SERVERS_DIR, framework.file)), `${id}: ${framework.file} does not exist`);
    assert.ok(Object.hasOwn(RUNTIME_REGISTRY, runtimeOf(framework)), `${id}: unregistered runtime`);
  }
});

test('the server file lives in the folder named after its runtime, which profile.js relies on', () => {
  for (const [id, framework] of Object.entries(FRAMEWORKS)) {
    assert.equal(framework.file.split('/')[0], runtimeOf(framework), `${id}: ${framework.file}`);
  }
});

test('each runtime in use has exactly one baseline, because ratios are taken against it', () => {
  const runtimes = new Set(Object.values(FRAMEWORKS).map(runtimeOf));
  for (const runtime of runtimes) {
    const baselines = Object.entries(FRAMEWORKS).filter(([, f]) => runtimeOf(f) === runtime && f.isBaseline);
    assert.equal(baselines.length, 1, `${runtime} needs exactly one baseline, found ${baselines.map(([id]) => id)}`);
  }
});

test('the default comparison sets name registered frameworks of a single runtime each', () => {
  for (const [label, ids] of [['DEFAULT_FRAMEWORKS', DEFAULT_FRAMEWORKS], ['BUN_FRAMEWORKS', BUN_FRAMEWORKS]]) {
    assert.ok(ids.every((id) => FRAMEWORKS[id]), `${label} names an unregistered framework`);
    assert.equal(new Set(ids.map((id) => runtimeOf(FRAMEWORKS[id]))).size, 1, `${label} mixes runtimes`);
    assert.ok(ids.some((id) => FRAMEWORKS[id].isBaseline), `${label} has no baseline`);
  }
});

test('every scenario is well-formed: unique id, a real method, a rooted path, a status', () => {
  const ids = SCENARIOS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate scenario ids');
  for (const scenario of SCENARIOS) {
    assert.match(scenario.id, /^[a-z][a-z0-9-]*$/, scenario.id);
    assert.ok(METHODS.has(scenario.method), `${scenario.id}: method ${scenario.method}`);
    assert.ok(scenario.path.startsWith('/'), `${scenario.id}: path`);
    assert.ok(Number.isInteger(scenario.expectStatus), `${scenario.id}: expectStatus`);
    assert.equal(typeof scenario.identicalOutput, 'boolean', `${scenario.id}: identicalOutput`);
    if (scenario.body !== undefined) assert.ok(scenario.method !== 'GET', `${scenario.id}: a GET carries a body`);
  }
});

test('the idiomatic scenario list is derived from the catalog flag, so the two can never disagree', () => {
  assert.deepEqual(IDIOMATIC_SCENARIOS, SCENARIOS.filter((s) => !s.identicalOutput).map((s) => s.id));
});

test('every disclosed deviation names a setting, both sides, a known direction and a reason', () => {
  for (const [id, deviations] of Object.entries(FRAMEWORK_DEVIATIONS)) {
    assert.ok(FRAMEWORKS[id], `${id}: not a registered framework`);
    for (const deviation of deviations) {
      for (const field of ['setting', 'from', 'to', 'why']) {
        assert.equal(typeof deviation[field], 'string', `${id}.${field}`);
        assert.notEqual(deviation[field], '', `${id}.${field}`);
      }
      assert.ok(['favours', 'costs', 'neutral'].includes(deviation.direction), `${id}: ${deviation.direction}`);
    }
  }
});

test('every profile declares what the planner and the publishability gate read', () => {
  for (const [name, profile] of Object.entries(PROFILES)) {
    assert.ok(Array.isArray(profile.connections) && profile.connections.length > 0, `${name}.connections`);
    assert.ok(Number.isInteger(profile.runs) && profile.runs > 0, `${name}.runs`);
    assert.equal(typeof profile.duration, 'string', `${name}.duration`);
    assert.equal(typeof profile.publishable, 'boolean', `${name}.publishable`);
  }
});
