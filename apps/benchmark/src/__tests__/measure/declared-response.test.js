import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SCENARIOS, getScenario } from '../../../catalog/scenarios.js';
import { ERROR_BODY, MIDDLEWARE_BODY, MIDDLEWARE_HEADERS } from '../../../catalog/servers/_shared/payloads.js';
import { checkDeclaredResponse, normalizeVolatile } from '../../measure/parity.js';

const middleware = getScenario('middleware-stack');
const error = getScenario('error-handling');
const staticFile = getScenario('static-file');
const postJson = getScenario('post-json');

const mwHeaders = (overrides = {}) => ({
  'x-request-id': '12345',
  'x-timestamp': '1700000000000',
  'x-framework': 'bench',
  'x-version': '1.0',
  'x-processed': 'true',
  'content-type': 'application/json',
  ...overrides,
});

test('the idiomatic scenarios declare the response every server must produce, even though the mechanism differs', () => {
  assert.deepEqual(error.expectedBody, ERROR_BODY);
  assert.deepEqual(middleware.expectedBody, MIDDLEWARE_BODY);
  assert.deepEqual(
    middleware.expectedHeaders,
    MIDDLEWARE_HEADERS.map(({ name, value }) => ({ name: name.toLowerCase(), value }))
  );
  assert.equal(staticFile.nonEmptyBody, true);
});

test('a server that returns the declared body and headers passes', () => {
  const problems = checkDeclaredResponse('koa', middleware, { status: 200, headers: mwHeaders(), body: JSON.stringify(MIDDLEWARE_BODY) });
  assert.deepEqual(problems, []);
});

test('error-handling fails for a server that answers with a different body, naming the server and the bytes', () => {
  const problems = checkDeclaredResponse('koa', error, {
    status: 500,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: 'Internal Server Error',
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^koa · error-handling: body "Internal Server Error" is not the declared body/);
});

test('middleware-stack fails when a server skips one of the five layers or sets a different value', () => {
  const { 'x-version': _dropped, ...missing } = mwHeaders();
  assert.deepEqual(
    checkDeclaredResponse('fast', middleware, { status: 200, headers: missing, body: JSON.stringify(MIDDLEWARE_BODY) }),
    ['fast · middleware-stack: response header x-version is missing']
  );
  assert.deepEqual(
    checkDeclaredResponse('fast', middleware, { status: 200, headers: mwHeaders({ 'x-framework': 'other' }), body: JSON.stringify(MIDDLEWARE_BODY) }),
    ['fast · middleware-stack: response header x-framework is "other", expected "bench"']
  );
});

test('a header whose value is volatile by design (null in the declaration) only has to be present', () => {
  const problems = checkDeclaredResponse('a', middleware, {
    status: 200,
    headers: mwHeaders({ 'x-timestamp': 'anything' }),
    body: JSON.stringify(MIDDLEWARE_BODY),
  });
  assert.deepEqual(problems, []);
});

test('static-file fails for an empty body and passes for a non-empty one', () => {
  assert.deepEqual(checkDeclaredResponse('a', staticFile, { status: 200, headers: {}, body: '' }), [
    'a · static-file: the response body is empty',
  ]);
  assert.deepEqual(checkDeclaredResponse('a', staticFile, { status: 200, headers: {}, body: 'benchmark static file\n' }), []);
});

test('a body that is not JSON is reported instead of throwing', () => {
  const problems = checkDeclaredResponse('a', middleware, { status: 200, headers: mwHeaders(), body: '<html>' });
  assert.match(problems[0], /a · middleware-stack: body "<html>" is not the declared body/);
});

test('a scenario with no declared response is never checked', () => {
  assert.deepEqual(checkDeclaredResponse('a', getScenario('hello-world'), { status: 200, headers: {}, body: 'x' }), []);
});

test('volatile fields are masked by the scenario that declares them, not by a hard-coded scenario id', () => {
  assert.deepEqual(postJson.volatileFields, ['user.id', 'user.createdAt']);
  const body = JSON.stringify({ success: true, user: { id: 42, name: 'John', createdAt: '2026-01-01T00:00:00Z' } });
  assert.equal(
    normalizeVolatile(postJson, body),
    JSON.stringify({ success: true, user: { id: '<volatile>', name: 'John', createdAt: '<volatile>' } })
  );
  assert.equal(normalizeVolatile(getScenario('hello-world'), body), body);
  assert.equal(normalizeVolatile(postJson, 'not json'), 'not json');
  assert.equal(normalizeVolatile({ volatileFields: ['a.b'] }, '{"a":1}'), '{"a":1}');
});

test('every scenario that declares an expected response also has a status to compare against', () => {
  for (const scenario of SCENARIOS.filter((s) => s.expectedBody || s.expectedHeaders)) {
    assert.equal(typeof scenario.expectStatus, 'number', scenario.id);
  }
});
