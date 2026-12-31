import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FRAMEWORK_DEVIATIONS, wireDisclosedIds } from '../../../catalog/deviations.js';
import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { checkWireSizeParity, responseHeaderBytes } from '../../measure/parity.js';

const withCharset = { 'content-type': 'application/json; charset=utf-8', 'content-length': '25', date: 'x' };
const withoutCharset = { 'content-type': 'application/json', 'content-length': '25', date: 'x' };

test('header bytes count every "name: value" line the way they travel on the wire', () => {
  assert.equal(responseHeaderBytes({ a: 'bc' }), 'a: bc\r\n'.length);
  assert.equal(responseHeaderBytes({ 'set-cookie': ['a=1', 'b=2'] }), 'set-cookie: a=1\r\nset-cookie: b=2\r\n'.length);
  assert.equal(responseHeaderBytes({}), 0);
});

test('servers that send the same number of header bytes pass', () => {
  assert.deepEqual(checkWireSizeParity({ a: withCharset, b: { ...withCharset } }), []);
});

test('an undisclosed difference in header bytes fails and names the server, the bytes and the reference', () => {
  const problems = checkWireSizeParity({ a: withCharset, b: withCharset, c: withoutCharset });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^c sends 15 fewer response header bytes? than the undisclosed servers \(a, b\)/);
  assert.match(problems[0], /disclose it as a deviation with affectsWire: true/);
});

test('a difference that the framework discloses as a wire deviation passes', () => {
  assert.deepEqual(checkWireSizeParity({ a: withCharset, b: withCharset, c: withoutCharset }, { disclosed: new Set(['c']) }), []);
});

test('undisclosed servers must agree with each other even when a disclosed one differs', () => {
  const problems = checkWireSizeParity(
    { a: withCharset, b: withoutCharset, c: withoutCharset },
    { disclosed: new Set(['c']) }
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /disagree/);
});

test('each runtime is compared within itself, because Date and Connection headers differ across runtimes', () => {
  const bunLike = { 'content-type': 'application/json; charset=utf-8', 'content-length': '25' };
  assert.deepEqual(
    checkWireSizeParity(
      { 'raw-node': withCharset, express: withCharset, 'raw-bun': bunLike, 'x-bun': bunLike },
      { runtimeById: { 'raw-node': 'node', express: 'node', 'raw-bun': 'bun', 'x-bun': 'bun' } }
    ),
    []
  );
});

test('the catalog marks exactly the frameworks whose JSON Content-Type differs from the reference servers', () => {
  assert.deepEqual(
    [...wireDisclosedIds()].sort(),
    ['elysia-bun', 'elysia-node', 'hono', 'hono-bun', 'nestjs-node', 'nextrush-bun', 'nextrush-bun-class', 'nextrush-node', 'nextrush-node-class']
  );
  for (const id of wireDisclosedIds()) assert.ok(FRAMEWORKS[id], id);
});

test('a wire deviation is only valid on a deviation that says how many bytes it changes', () => {
  for (const deviations of Object.values(FRAMEWORK_DEVIATIONS)) {
    for (const deviation of deviations.filter((d) => d.affectsWire)) {
      assert.match(deviation.why, /\d+ (fewer|more) response-header bytes?/);
    }
  }
});
