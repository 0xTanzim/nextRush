import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { CORE_SCENARIOS, getScenario } from '../../../catalog/scenarios.js';
import { headersResponse } from '../../../catalog/servers/_shared/payloads.js';
import { SERVERS_DIR } from '../../core/paths.js';
import { buildWrkScript, needsGeneratedScript } from '../../drivers/wrk.js';

const scenario = getScenario('header-heavy');

test('header-heavy exists as a like-for-like GET carrying 10 to 12 request headers', () => {
  assert.ok(scenario, 'header-heavy scenario must exist');
  assert.equal(scenario.method, 'GET');
  assert.equal(scenario.path, '/headers');
  assert.equal(scenario.expectStatus, 200);
  assert.equal(scenario.identicalOutput, true);
  assert.equal(scenario.category, 'headers');
  const count = Object.keys(scenario.headers).length;
  assert.ok(count >= 10 && count <= 12, `expected 10-12 request headers, got ${count}`);
});

test('request header names are unique ignoring case and avoid headers the client or transport owns', () => {
  const names = Object.keys(scenario.headers).map((name) => name.toLowerCase());
  assert.equal(new Set(names).size, names.length);
  for (const owned of ['host', 'connection', 'content-length', 'transfer-encoding']) {
    assert.ok(!names.includes(owned), `${owned} is set by the load generator, not the scenario`);
  }
  assert.equal(scenario.headers['Accept-Encoding'], 'identity', 'compression would add per-framework work to a header test');
});

test('it stays out of the core suite so the publishable sweep keeps its definition', () => {
  assert.ok(!CORE_SCENARIOS.includes('header-heavy'));
});

test('headersResponse echoes the two headers every server must read, defaulting to empty strings', () => {
  assert.deepEqual(headersResponse('bench-0001', 'agent/1'), { requestId: 'bench-0001', userAgent: 'agent/1' });
  assert.deepEqual(headersResponse(undefined, null), { requestId: '', userAgent: '' });
});

test('every registered server serves /headers', () => {
  for (const [id, framework] of Object.entries(FRAMEWORKS)) {
    const source = readFileSync(`${SERVERS_DIR}/${framework.file}`, 'utf8');
    assert.match(source, /['"`]\/headers['"`]/, `${id} has no /headers route`);
    assert.match(source, /headersResponse/, `${id} must build the body with headersResponse`);
  }
});

test('wrk gets a generated script for a GET that carries headers, and none for a bare GET', () => {
  assert.equal(needsGeneratedScript(scenario), true);
  assert.equal(needsGeneratedScript({ method: 'GET', path: '/' }), false);
  assert.equal(needsGeneratedScript({ method: 'POST', body: '{}' }), true);
});

test('the GET script sets every header and never switches the method to POST', () => {
  const script = buildWrkScript(scenario);
  assert.doesNotMatch(script, /wrk\.method\s*=\s*"POST"/);
  assert.doesNotMatch(script, /wrk\.body/);
  for (const name of Object.keys(scenario.headers)) assert.ok(script.includes(`wrk.headers["${name}"]`), `${name} missing`);
});
