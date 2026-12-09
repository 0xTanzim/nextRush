import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeBenchmarkSchema } from '../../cli/benchmark-config.js';
import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { PROFILES } from '../../../catalog/profiles.js';
import {
  CORE_SCENARIOS,
  QUICK_SCENARIOS,
  SCENARIOS,
  SUITE_ALL,
  describeSuites,
  scenariosInSuite,
  suiteNames,
} from '../../../catalog/scenarios.js';
import { resolveRunInvocation } from '../../cli/run-plan.js';

test('the core and quick suites are the same scenarios, in the same order, as before they were tagged', () => {
  assert.deepEqual(CORE_SCENARIOS, [
    'hello-world',
    'json-serialize',
    'route-params',
    'query-string',
    'post-json',
    'realistic-api',
    'middleware-stack',
    'high-params',
  ]);
  assert.deepEqual(QUICK_SCENARIOS, ['hello-world', 'route-params', 'post-json', 'middleware-stack']);
});

test('a suite is whatever the scenarios tag themselves into, so a new scenario needs no list edit', () => {
  const list = [
    { id: 'a', suites: ['smoke'] },
    { id: 'b', suites: ['smoke', 'core'] },
    { id: 'c' },
  ];
  assert.deepEqual(scenariosInSuite('smoke', list).map((s) => s.id), ['a', 'b']);
  assert.deepEqual(scenariosInSuite(SUITE_ALL, list).map((s) => s.id), ['a', 'b', 'c']);
  assert.deepEqual(scenariosInSuite('missing', list), []);
  assert.deepEqual(suiteNames(list), ['all', 'core', 'smoke']);
});

test('every suite tag in the catalog is a plain lowercase name and never the reserved "all"', () => {
  for (const scenario of SCENARIOS) {
    for (const tag of scenario.suites ?? []) {
      assert.match(tag, /^[a-z][a-z0-9-]*$/, `${scenario.id}: ${tag}`);
      assert.notEqual(tag, SUITE_ALL, `${scenario.id} tags the reserved suite`);
    }
  }
  assert.deepEqual(suiteNames(), ['all', 'core', 'quick']);
});

test('--suite rejects a name that is not a suite instead of silently running every scenario', () => {
  const opts = { driverAvailable: () => true };
  assert.throws(
    () => resolveRunInvocation({ suite: 'cor' }, opts),
    (error) =>
      error.code === 'E_UNKNOWN_SUITE' && /did you mean core\?/.test(error.message) && /all, core, quick/.test(error.fix)
  );
  assert.equal(resolveRunInvocation({ suite: 'all' }, opts).scenarios.length, SCENARIOS.length);
  assert.deepEqual(resolveRunInvocation({ suite: 'core' }, opts).scenarios.map((s) => s.id), CORE_SCENARIOS);
  assert.deepEqual(resolveRunInvocation({ suite: 'quick' }, opts).scenarios.map((s) => s.id), QUICK_SCENARIOS);
});

test('the quick profile still defaults to the quick suite, and an explicit suite wins over it', () => {
  const opts = { driverAvailable: () => true };
  assert.deepEqual(resolveRunInvocation({ profile: 'quick' }, opts).scenarios.map((s) => s.id), QUICK_SCENARIOS);
  assert.deepEqual(resolveRunInvocation({ profile: 'quick', suite: 'core' }, opts).scenarios.map((s) => s.id), CORE_SCENARIOS);
});

test('--describe lists every suite with its scenario ids', () => {
  const schema = describeBenchmarkSchema({
    profiles: PROFILES,
    scenarios: SCENARIOS,
    suites: describeSuites(),
    coreScenarios: CORE_SCENARIOS,
    frameworks: FRAMEWORKS,
    drivers: [],
    options: [],
    exitCodes: {},
    errorShape: [],
  });
  assert.deepEqual(Object.keys(schema.suites), ['all', 'core', 'quick']);
  assert.deepEqual(schema.suites.core, CORE_SCENARIOS);
  assert.deepEqual(schema.suites.all, SCENARIOS.map((s) => s.id));
});
