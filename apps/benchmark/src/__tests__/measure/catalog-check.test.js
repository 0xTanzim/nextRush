import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { BUN_FRAMEWORKS, DEFAULT_FRAMEWORKS, FRAMEWORKS } from '../../../catalog/frameworks.js';
import { FRAMEWORK_DEVIATIONS } from '../../../catalog/deviations.js';
import { PROFILES } from '../../../catalog/profiles.js';
import { SCENARIOS } from '../../../catalog/scenarios.js';
import { IDIOMATIC_SCENARIOS, WORK_MANIFEST } from '../../../catalog/work-manifest.js';
import { SERVERS_DIR } from '../../core/paths.js';
import { runtimeIds, runtimeOf } from '../../exec/runtimes.js';
import { validateCatalog } from '../../measure/catalog-check.js';

function realCatalog() {
  return structuredClone({
    frameworks: FRAMEWORKS,
    scenarios: SCENARIOS,
    deviations: FRAMEWORK_DEVIATIONS,
    profiles: PROFILES,
    workManifest: WORK_MANIFEST,
    idiomaticScenarioIds: IDIOMATIC_SCENARIOS,
    defaultSets: { DEFAULT_FRAMEWORKS, BUN_FRAMEWORKS },
  });
}

const environment = { runtimeOf, runtimeIds: runtimeIds(), serversDir: SERVERS_DIR, fileExists: existsSync };

const codesOf = (catalog) => validateCatalog({ ...catalog, ...environment }).map((v) => v.code);

test('the shipped catalog has no violations', () => {
  assert.deepEqual(validateCatalog({ ...realCatalog(), ...environment }), []);
});

test('every violation carries code, subject, message and a one-shot fix', () => {
  const catalog = realCatalog();
  delete catalog.frameworks.express.name;
  const [first] = validateCatalog({ ...catalog, ...environment });
  assert.deepEqual(Object.keys(first).sort(), ['code', 'fix', 'message', 'subject']);
  assert.equal(first.code, 'E_CATALOG_FRAMEWORK_FIELD');
  assert.equal(first.subject, 'express');
  assert.match(first.fix, /catalog\/frameworks\.js/);
});

const planted = [
  ['a framework whose server file is missing', 'E_CATALOG_SERVER_MISSING', (c) => { c.frameworks.koa.file = 'node/does-not-exist.js'; }],
  ['a framework on an unregistered runtime', 'E_CATALOG_RUNTIME_UNKNOWN', (c) => { c.frameworks.koa.runtime = 'quickjs'; }],
  ['a server file outside its runtime folder', 'E_CATALOG_RUNTIME_DIR', (c) => { c.frameworks.koa.file = 'bun/raw-bun.js'; }],
  ['a runtime with two baselines', 'E_CATALOG_BASELINE', (c) => { c.frameworks.koa.isBaseline = true; }],
  ['a runtime with no baseline', 'E_CATALOG_BASELINE', (c) => { delete c.frameworks['raw-node'].isBaseline; }],
  ['a default set naming an unregistered framework', 'E_CATALOG_DEFAULT_SET', (c) => { c.defaultSets.DEFAULT_FRAMEWORKS.push('ghost'); }],
  ['a default set that mixes runtimes', 'E_CATALOG_DEFAULT_SET', (c) => { c.defaultSets.BUN_FRAMEWORKS.push('koa'); }],
  ['a duplicate scenario id', 'E_CATALOG_SCENARIO', (c) => { c.scenarios.push({ ...c.scenarios[0] }); }],
  ['a scenario with an unknown method', 'E_CATALOG_SCENARIO', (c) => { c.scenarios[0].method = 'FETCH'; }],
  ['a GET scenario with a body', 'E_CATALOG_SCENARIO', (c) => { c.scenarios[0].body = '{}'; }],
  ['a scenario tagged with the reserved suite "all"', 'E_CATALOG_SCENARIO_SUITE', (c) => { c.scenarios[0].suites = ['all']; }],
  ['equalWork:false on an idiomatic scenario', 'E_CATALOG_SCENARIO', (c) => { c.scenarios.find((s) => !s.identicalOutput).equalWork = false; }],
  ['a deviation for an unregistered framework', 'E_CATALOG_DEVIATION', (c) => { c.deviations.ghost = []; }],
  ['a deviation with an unknown direction', 'E_CATALOG_DEVIATION', (c) => { c.deviations.koa = [{ setting: 's', from: 'a', to: 'b', why: 'w', direction: 'sideways' }]; }],
  ['a publishable profile that measures one framework', 'E_CATALOG_PROFILE', (c) => { delete c.profiles.modern.comparison; }],
  ['a profile with no runs', 'E_CATALOG_PROFILE', (c) => { c.profiles.quick.runs = 0; }],
  ['a framework with no work-manifest entry', 'E_CATALOG_WORK_MANIFEST', (c) => { delete c.workManifest.koa; }],
  ['a work-manifest that skips an idiomatic scenario', 'E_CATALOG_WORK_MANIFEST', (c) => { delete c.workManifest.koa['error-handling']; }],
  ['a work-manifest entry for an unregistered framework', 'E_CATALOG_WORK_MANIFEST', (c) => { c.workManifest.ghost = {}; }],
];

for (const [label, code, mutate] of planted) {
  test(`planted violation is caught: ${label}`, () => {
    const catalog = realCatalog();
    mutate(catalog);
    assert.ok(codesOf(catalog).includes(code), `${code} not reported for: ${label}`);
  });
}

test('the idiomatic scenario list is derived from the catalog flag, so the two can never disagree', () => {
  assert.deepEqual(IDIOMATIC_SCENARIOS, SCENARIOS.filter((s) => !s.identicalOutput).map((s) => s.id));
});
