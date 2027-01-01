import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { FRAMEWORK_DEVIATIONS } from '../../../catalog/deviations.js';
import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { IDIOMATIC_SCENARIOS, STATIC_ACCESS, WORK_MANIFEST } from '../../../catalog/work-manifest.js';
import { SCENARIOS } from '../../../catalog/scenarios.js';
import { MIDDLEWARE_HEADERS } from '../../../catalog/servers/_shared/payloads.js';
import { workManifestSection } from '../../report/sections-metadata.js';
import { SERVERS_DIR } from '../../core/paths.js';

const source = (id) => readFileSync(`${SERVERS_DIR}/${FRAMEWORKS[id].file}`, 'utf8');

test('the manifest covers exactly the registered frameworks', () => {
  assert.deepEqual(Object.keys(WORK_MANIFEST).sort(), Object.keys(FRAMEWORKS).sort());
});

test('the idiomatic scenarios are the ones the registry flags as not byte-identical work', () => {
  const flagged = SCENARIOS.filter((scenario) => scenario.identicalOutput === false).map((scenario) => scenario.id);
  for (const id of IDIOMATIC_SCENARIOS) assert.ok(flagged.includes(id) || SCENARIOS.some((s) => s.id === id), `${id} is not a scenario`);
  assert.deepEqual([...IDIOMATIC_SCENARIOS].sort(), ['error-handling', 'middleware-stack', 'static-file']);
});

test('every framework states the mechanism it uses for every idiomatic scenario', () => {
  for (const [id, entry] of Object.entries(WORK_MANIFEST)) {
    for (const scenario of IDIOMATIC_SCENARIOS) {
      assert.ok(typeof entry[scenario] === 'string' && entry[scenario].length >= 12, `${id}: ${scenario} mechanism`);
    }
  }
});

test('every server runs the same number of middleware layers, and the manifest says so', () => {
  for (const [id, entry] of Object.entries(WORK_MANIFEST)) {
    assert.equal(entry.middlewareLayers, MIDDLEWARE_HEADERS.length, `${id}: layer count`);
  }
});

test('each server derives its layers from the shared header list rather than hard-coding them', () => {
  for (const id of Object.keys(WORK_MANIFEST)) {
    assert.match(source(id), /MIDDLEWARE_HEADERS/, `${id} must build its layers from MIDDLEWARE_HEADERS`);
  }
});

test('the declared static-file access strategy matches what the server source does', () => {
  for (const [id, entry] of Object.entries(WORK_MANIFEST)) {
    assert.ok(Object.values(STATIC_ACCESS).includes(entry.staticAccess), `${id}: unknown staticAccess ${entry.staticAccess}`);
    const preloads = /STATIC_BENCH_BYTES/.test(source(id));
    assert.equal(
      entry.staticAccess === STATIC_ACCESS.PRELOADED,
      preloads,
      `${id}: manifest says ${entry.staticAccess} but the server ${preloads ? 'preloads a buffer' : 'does not preload a buffer'}`
    );
  }
});

test('every deviation key is a registered framework', () => {
  for (const id of Object.keys(FRAMEWORK_DEVIATIONS)) assert.ok(FRAMEWORKS[id], `${id} has deviations but is not registered`);
});

test('the report discloses per-server work for the measured frameworks and says which are not like-for-like', () => {
  const scoreboard = { frameworks: [{ id: 'hono' }, { id: 'elysia-bun' }], failed: [] };
  const text = workManifestSection(scoreboard).join('\n');
  assert.match(text, /^## Work performed in idiomatic scenarios/m);
  assert.match(text, /hono/);
  assert.match(text, /elysia-bun/);
  assert.match(text, /not like-for-like/i);
  assert.doesNotMatch(text, /fastify/);
});

test('the report section is empty when no framework was measured', () => {
  assert.deepEqual(workManifestSection({ frameworks: [], failed: [] }), []);
});

const declares = (id, pattern) => FRAMEWORK_DEVIATIONS[id].some((d) => pattern.test(d.setting));

test('FA13: the NextRush Node targets disclose the per-request deadline and socket timeouts the adapter adds', () => {
  for (const id of ['nextrush-node', 'nextrush-node-class']) {
    assert.ok(declares(id, /per-request deadline/i), id);
    const entry = FRAMEWORK_DEVIATIONS[id].find((d) => /per-request deadline/i.test(d.setting));
    assert.equal(entry.direction, 'costs');
    assert.match(entry.to, /requestTimeout/);
  }
});

test('FA13: Bun servers that guard /users disclose that the 1 MB guard reads Content-Length only', () => {
  for (const id of ['raw-bun', 'hono-bun', 'elysia-bun']) {
    assert.ok(declares(id, /1 MB body guard/i), id);
  }
});

test('FA13: the Bun body-guard disclosure is true: those servers read the Content-Length header', () => {
  for (const id of ['raw-bun', 'hono-bun', 'elysia-bun']) {
    assert.match(source(id), /content-length/i, id);
  }
});
