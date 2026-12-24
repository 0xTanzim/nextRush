/**
 * Real-workerd conformance — edge adapter (task 3.3).
 *
 * Bundles the worker entry (edge adapter + app) with esbuild and loads it into a
 * REAL workerd isolate via miniflare, then dispatches requests and asserts the
 * same core behaviors the cross-adapter suite pins — proving the edge adapter
 * on-runtime, not simulated under Node/vitest.
 *
 * @remarks
 * **Architectural limit, not an oversight (F-01 follow-up).** Unlike Bun/Deno
 * (which run their real binary IN-PROCESS with the test, so
 * `defineConformanceSuite`'s per-test `configure` closures work normally),
 * workerd only ever runs as a genuinely separate isolate reached over HTTP via
 * `miniflare.dispatchFetch`. The shared suite's `configure: (app) => void`
 * closures are built fresh per test case in the Node test process and cannot
 * cross that isolate boundary — there is no mechanism to transmit an arbitrary
 * function into a running workerd isolate at request time. Running the FULL
 * shared suite here would require redefining the `ConformanceDriver.dispatch`
 * contract as data (a named/serializable configuration) instead of a closure —
 * a breaking change to the driver contract every built-in and external driver
 * uses, and its own RFC-gated decision, not something this change makes
 * unilaterally. This file instead hand-curates a widened set of real-isolate
 * assertions that a static worker script CAN express, closing part of the gap
 * honestly rather than claiming full parity it cannot deliver.
 *
 * Requires `miniflare` and `esbuild` (installed in CI). Run:
 *   node --test conformance.workerd.test.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const here = dirname(fileURLToPath(import.meta.url));

/** Bundle worker.mjs (resolving @nextrush/* via node_modules) into one ESM module. */
async function bundleWorker() {
  const result = await build({
    entryPoints: [join(here, 'worker.mjs')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    conditions: ['workerd', 'worker', 'import'],
    write: false,
  });
  return result.outputFiles[0].text;
}

/** One miniflare instance per test run, sharing the bundled worker. */
let mf;
/** A second instance, bound to a real port for hand-written request lines. */
let socketInstance;
const suiteSource = readFileSync(join(here, '../src/suite.ts'), 'utf8');
const scenarioList = /export const EXPECTED_CONFORMANCE_SCENARIO_IDS = \[([\s\S]*?)\] as const;/.exec(
  suiteSource
);
assert.ok(scenarioList, 'canonical scenario IDs must be declared in src/suite.ts');
const EXPECTED_CONFORMANCE_SCENARIO_IDS = [...scenarioList[1].matchAll(/^\s*'((?:[^'\\]|\\.)*)'\s*,?\s*$/gm)].map(
  ([, scenario]) => scenario
);
assert.equal(EXPECTED_CONFORMANCE_SCENARIO_IDS.length, 93);
const CONFORMANCE_MANIFEST_HASH = 'fnv1a32:994e6f11';
const executedScenarioIds = new Set();
const WORKERD_MAPPED_SCENARIO_IDS = new Set([
  '#3 route params: a case-insensitive match binds the case the client sent',
  '#4 request headers: duplicate fields read back as one comma-joined value via ctx.get()',
  '#2 query parsing: malformed percent sequences survive verbatim; bare keys and + follow the shared rules',
  '#20 (F-02) streaming: ctx.stream() delivers written chunks concatenated, in order',
  '#11 body reading: over-limit body → 413 (BodyTooLarge)',
  '#10 (F-03): HEAD carries a Content-Length equal to the equivalent GET body length',
  '#6 Set-Cookie: an array sets multiple cookies and survives empty responses',
  '#12 error propagation: HttpError exposes status+message; unknown → 500, no leak',
  '#12 an error status that nothing wrote is answered with the framework body',
  '#49 return settlement: a returned array answers as JSON',
  '#49 return settlement: a returned Response keeps status, headers and body',
  '#12 (F-V07, F-V08): a malformed JSON body answers one error body on every adapter',
  '#12 (F-V09): the rejecting policy answers 415 for an unparsed content type before the handler runs',
  '#12 the default policy leaves an unparsed content type to the handler, as it always has',
  '#12 mounted route async throw restores ctx.path before setErrorHandler observes it',
]);
const WORKERD_UNSATISFIED_REASON = {
  code: 'WORKERD_SCENARIO_NOT_EXERCISED',
  message: 'No workerd behavior test completed all assertions for this canonical scenario.',
};
function computeConformanceManifestHash(names) {
  let hash = 0x811c9dc5;
  const input = new TextEncoder().encode(names.join('\n'));
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input[index] ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a32:${hash.toString(16).padStart(8, '0')}`;
}


const WORKERD_COMPATIBILITY_DATE = '2026-01-01';

async function buildWorkerConfig() {
  return {
    config: {
      name: 'conformance',
      compatibilityDate: WORKERD_COMPATIBILITY_DATE,
      manifest: {
        mainModule: 'worker.mjs',
        modulesRoot: '/',
        modules: {
          'worker.mjs': {
            type: 'esm',
            contents: await bundleWorker(),
          },
        },
      },
    },
  };
}

async function getMf() {
  if (!mf) {
    mf = new Miniflare({
      workers: [await buildWorkerConfig()],
    });
  }
  return mf;
}

test.after(async () => {
  await mf?.dispose();
  await socketInstance?.mf.dispose();
});

/** A free loopback port, so the socket instance never collides with another run. */
async function getFreePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * A second instance that listens on a real port.
 *
 * @remarks
 * Needed because `dispatchFetch` builds its `Request` from a URL in THIS process,
 * so it is Node's URL parser — not workerd's — that decides what a dot segment in
 * the string becomes. Observing what the platform does with a request line
 * therefore requires writing the request line by hand over a socket.
 */
async function getSocketInstance() {
  if (socketInstance !== undefined) return socketInstance;
  const port = await getFreePort();
  const worker = new Miniflare({
    port,
    host: '127.0.0.1',
    workers: [await buildWorkerConfig()],
  });
  await worker.ready;
  socketInstance = { mf: worker, port };
  return socketInstance;
}

/**
 * Write a request line by hand and parse the response.
 *
 * @remarks
 * Resolves as soon as the promised body is complete instead of waiting for EOF:
 * the platform keeps the connection alive for its idle timeout even after
 * `Connection: close`, which would make every case here cost seconds. Lengths are
 * compared in UTF-16 units, which is exact for the ASCII bodies these requests
 * produce.
 */
function rawRequest(port, target, extraHeaders = '') {
  const parse = (raw) => {
    const separator = raw.indexOf('\r\n\r\n');
    const head = separator === -1 ? raw : raw.slice(0, separator);
    return {
      status: Number.parseInt(head.split(' ')[1] ?? '0', 10),
      body: separator === -1 ? '' : raw.slice(separator + 4),
    };
  };

  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(
        `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\n${extraHeaders}Connection: close\r\n\r\n`
      );
    });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      raw += chunk;
      const separator = raw.indexOf('\r\n\r\n');
      if (separator === -1) return;
      const length = /content-length: *(\d+)/i.exec(raw.slice(0, separator));
      if (length !== null && raw.length >= separator + 4 + Number(length[1])) {
        socket.destroy();
        resolve(parse(raw));
      }
    });
    socket.on('end', () => resolve(parse(raw)));
    socket.on('error', reject);
  });
}

test('platform limit: workerd resolves a dot segment before the framework sees it on real workerd', async () => {
  const { port } = await getSocketInstance();

  const cases = [
    ['/files/../admin', '/admin'],
    ['/files/%2e%2e/admin', '/admin'],
    ['/files/%2E%2E/admin', '/admin'],
    ['/a/./b', '/a/b'],
  ];
  for (const [target, resolved] of cases) {
    const { status, body } = await rawRequest(port, target);
    assert.equal(status, 200, `${target} did not reach the handler as a resolved path`);
    assert.equal(JSON.parse(body).path, resolved);
  }

  const dotted = await rawRequest(port, '/files/..hidden');
  assert.equal(dotted.status, 200);
  assert.equal(JSON.parse(dotted.body).path, '/files/..hidden');
});

test('GET dispatch: method + path + query on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/users?a=1');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.method, 'GET');
  assert.equal(body.path, '/users');
  assert.equal(body.a, '1');
});

test('route params: a case-insensitive match binds the case the client sent on real workerd', async () => {
  const instance = await getMf();

  const paramRes = await instance.dispatchFetch('http://localhost/API/Users/ABC123');
  assert.equal(paramRes.status, 200);
  const paramBody = await paramRes.json();
  assert.equal(paramBody.name, 'ABC123');
  assert.equal(paramBody.path, '/users/abc123');

  const wildcardRes = await instance.dispatchFetch('http://localhost/API/Files/Foo/Bar.TXT');
  assert.equal((await wildcardRes.json()).wildcard, 'Foo/Bar.TXT');

  const encodedRes = await instance.dispatchFetch('http://localhost/API/Users/%41%42');
  assert.equal((await encodedRes.json()).name, 'AB');

  const slashRes = await instance.dispatchFetch('http://localhost/API/Users/a%2Fb');
  assert.equal((await slashRes.json()).name, 'a/b');
  executedScenarioIds.add(
    '#3 route params: a case-insensitive match binds the case the client sent'
  );
});

test('duplicate request headers read back comma-joined via ctx.get() on real workerd', async () => {
  const headers = new Headers();
  headers.append('x-dup', 'one');
  headers.append('x-dup', 'two');
  const res = await (await getMf()).dispatchFetch('http://localhost/dup', { headers });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { value: 'one, two', upper: 'one, two' });
  executedScenarioIds.add(
    '#4 request headers: duplicate fields read back as one comma-joined value via ctx.get()'
  );
});

test('query parsing: malformed percent, bare key, +, encoded denial key, and over-long query on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch(
    'http://localhost/q-echo?a=%E0%A4%A&flag&plus=hello+world&%5f%5fproto%5f%5f=evil'
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.a, '%E0%A4%A');
  assert.equal(body.flag, '');
  assert.equal(body.plus, 'hello world');
  assert.deepEqual(body.keys, ['a', 'flag', 'plus']);

  const longRes = await (await getMf()).dispatchFetch(`http://localhost/q-echo?a=${'x'.repeat(2100)}`);
  assert.equal(longRes.status, 200);
  assert.deepEqual((await longRes.json()).keys, []);
  executedScenarioIds.add(
    '#2 query parsing: malformed percent sequences survive verbatim; bare keys and + follow the shared rules'
  );
});

test('streaming: ctx.stream() chunks concatenate in order on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/stream-echo');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'alpha-beta-gamma');
  executedScenarioIds.add(
    '#20 (F-02) streaming: ctx.stream() delivers written chunks concatenated, in order'
  );
});

test('body limit: an over-limit body answers the exact 413 shape on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/echo', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: 'x'.repeat(1024 * 1024 + 1),
  });
  assert.equal(res.status, 413);
  assert.equal(res.headers.get('content-type'), 'application/json');
  const body = await res.json();
  assert.equal(body.schema, 'nextrush.error.v1');
  assert.equal(body.error, 'BodyTooLargeError');
  assert.equal(body.code, 'BODY_TOO_LARGE');
  assert.equal(body.status, 413);
  assert.equal(body.details.limit, 1048576);
  assert.ok(body.details.received > 1048576);
  executedScenarioIds.add('#11 body reading: over-limit body → 413 (BodyTooLarge)');
});

test('POST body JSON round-trip on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/echo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"n":7}',
  });
  const body = await res.json();
  assert.equal(body.echo.n, 7);
});

test('thrown HttpError and unknown errors map to safe responses on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/boom');
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('content-type'), 'application/json');
  const httpError = await res.json();
  assert.equal(httpError.message, 'Forbidden-XYZ');
  assert.equal(httpError.status, 403);
  const unknown = await (await getMf()).dispatchFetch('http://localhost/crash');
  assert.equal(unknown.status, 500);
  assert.ok(!(await unknown.text()).includes('secret-leak-123'));
  executedScenarioIds.add(
    '#12 error propagation: HttpError exposes status+message; unknown → 500, no leak'
  );
});

test('F-03 (widened): HEAD carries Content-Length equal to the GET body length on real workerd', async () => {
  const instance = await getMf();
  const getRes = await instance.dispatchFetch('http://localhost/');
  const getBody = await getRes.text();
  const headRes = await instance.dispatchFetch('http://localhost/', { method: 'HEAD' });
  assert.equal(await headRes.text(), '');
  assert.equal(headRes.headers.get('content-length'), String(new TextEncoder().encode(getBody).length));
  executedScenarioIds.add(
    '#10 (F-03): HEAD carries a Content-Length equal to the equivalent GET body length'
  );
});

test('response conformance: Set-Cookie array sets multiple cookies on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/cookies');
  assert.equal(res.status, 204);
  assert.equal(await res.text(), '');
  assert.deepEqual(res.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/']);
  executedScenarioIds.add('#6 Set-Cookie: an array sets multiple cookies and survives empty responses');
});

test('never unanswered: a serialization failure is answered with a 500 on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/unserializable');
  assert.equal(res.status, 500);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.notEqual(await res.text(), '');
});

test('never unanswered: an error status that nothing wrote is answered on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/nothing-written');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.deepEqual(await res.json(), {
    schema: 'nextrush.error.v1',
    error: 'HttpError',
    code: 'SERVICE_UNAVAILABLE',
    message: 'Service Unavailable',
    status: 503,
  });
  executedScenarioIds.add(
    '#12 an error status that nothing wrote is answered with the framework body'
  );
});

test('boot-before-dispatch: a route declared on the app router is reached on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/booted');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { booted: true });
});

test('RFC-050: a returned array is answered as JSON on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/returned-array');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.equal(await res.text(), '[{"id":1},{"id":2}]');
  executedScenarioIds.add('#49 return settlement: a returned array answers as JSON');
});

test('RFC-050: a returned Response keeps its status and headers on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/returned-response');
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.equal(res.headers.get('x-made'), 'yes');
  assert.equal(await res.text(), '{"id":1}');
  executedScenarioIds.add('#49 return settlement: a returned Response keeps status, headers and body');
});

test('boot-before-dispatch: an unrouted path is a 404, not an empty 200, on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/unrouted');
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.deepEqual(await res.json(), {
    schema: 'nextrush.error.v1',
    error: 'HttpError',
    message: 'Not Found',
    code: 'NOT_FOUND',
    status: 404,
  });
});

test('error body: a malformed body answers one framework body, with no engine text, on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/bad-json', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{ "unterminated": ',
  });

  assert.equal(res.status, 400);
  assert.equal(res.headers.get('content-type'), 'application/json');
  const body = await res.json();
  assert.equal(body.error, 'BodyParserError');
  assert.equal(body.message, 'Invalid JSON');
  assert.equal(body.code, 'INVALID_JSON');
  assert.equal(body.status, 400);
  assert.equal(Array.isArray(body.causeChain), true);
  assert.equal(body.causeChain.length, 1);
  assert.equal(body.causeChain[0].relation, 'root');
  assert.equal(typeof body.causeChain[0].message, 'string');
  executedScenarioIds.add(
    '#12 (F-V07, F-V08): a malformed JSON body answers one error body on every adapter'
  );
});

test('unparsed content type: the rejecting policy answers 415 before the handler on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/reject-xml', {
    method: 'POST',
    headers: { 'content-type': 'application/xml' },
    body: '<note/>',
  });

  assert.equal(res.status, 415);
  const body = await res.json();
  assert.equal(body.code, 'UNSUPPORTED_CONTENT_TYPE');
  assert.equal(body.reached, undefined);
  executedScenarioIds.add(
    '#12 (F-V09): the rejecting policy answers 415 for an unparsed content type before the handler runs'
  );
});

test('unparsed content type: the default policy leaves the body undefined and continues on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/ignore-xml', {
    method: 'POST',
    headers: { 'content-type': 'application/xml' },
    body: '<note/>',
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { body: null });
  executedScenarioIds.add(
    '#12 the default policy leaves an unparsed content type to the handler, as it always has'
  );
});

test('HTTP QUERY (RFC 10008): parametric route with JSON body, empty body, and 415 Accept-Query on real workerd', async () => {
  const instance = await getMf();

  const okRes = await instance.dispatchFetch('http://localhost/query-search/acme?page=2', {
    method: 'QUERY',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: 'workers' }),
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('accept-query'), 'application/json');
  assert.equal(okRes.headers.get('content-location'), '/results/acme');
  assert.deepEqual(await okRes.json(), {
    method: 'QUERY',
    tenantId: 'acme',
    page: '2',
    body: { q: 'workers' },
  });

  const emptyRes = await instance.dispatchFetch('http://localhost/query-search/acme', {
    method: 'QUERY',
    headers: { 'content-type': 'application/json' },
  });
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), {
    method: 'QUERY',
    tenantId: 'acme',
    body: null,
  });

  const badRes = await instance.dispatchFetch('http://localhost/query-search/acme', {
    method: 'QUERY',
    headers: { 'content-type': 'text/plain' },
    body: 'SELECT *',
  });
  assert.equal(badRes.status, 415);
  assert.equal(badRes.headers.get('accept-query'), 'application/json');
});

test('ctx.headers shape, duplicate folding, set-cookie 0/1/2 parity, Object.freeze, spread, and zero symbols on real workerd', async () => {
  const instance = await getMf();

  const res0 = await instance.dispatchFetch('http://localhost/headers-shape', {
    headers: [
      ['x-dup', 'one'],
      ['x-dup', 'two'],
      ['x-extra', 'alpha'],
    ],
  });
  assert.equal(res0.status, 200);
  const body0 = await res0.json();
  assert.equal(body0.dupLower, 'one, two');
  assert.equal(body0.dupUpperIsUndefined, true);
  assert.equal(body0.setCookie, null);
  assert.equal(body0.setCookieIsArray, false);
  assert.equal(body0.frozen, true);
  assert.equal(body0.ownSymbolCount, 0);
  assert.equal(body0.spreadBefore['x-dup'], 'one, two');
  assert.equal(body0.spreadBefore['x-extra'], 'alpha');
  assert.deepEqual(body0.spreadAfter, body0.spreadBefore);

  const res1 = await instance.dispatchFetch('http://localhost/headers-shape', {
    headers: [['set-cookie', 'a=1']],
  });
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.setCookie, 'a=1');
  assert.equal(body1.setCookieIsArray, false);
  assert.equal(body1.frozen, true);
  assert.equal(body1.ownSymbolCount, 0);

  const { port } = await getSocketInstance();
  const res2 = await rawRequest(
    port,
    '/headers-shape',
    'Set-Cookie: a=1\r\nSet-Cookie: b=2\r\n'
  );
  assert.equal(res2.status, 200);
  const body2 = JSON.parse(res2.body);
  assert.deepEqual(body2.setCookie, ['a=1', 'b=2']);
  assert.equal(body2.setCookieIsArray, true);
  assert.equal(body2.frozen, true);
  assert.equal(body2.ownSymbolCount, 0);
});

test('mounted route async throw restores ctx.path before setErrorHandler observes it on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/api/v1/orders/99');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    observedPath: '/api/v1/orders/99',
    err: 'boom:/orders/99',
  });
  executedScenarioIds.add(
    '#12 mounted route async throw restores ctx.path before setErrorHandler observes it'
  );
});

test('hung async setErrorHandler respects handler timeout 504 on real workerd', async () => {
  const res = await (await getMf()).dispatchFetch('http://localhost/hung-error-handler');
  assert.equal(res.status, 504);
});

test('conformance ledger accounts for the canonical 93-scenario denominator', () => {
  assert.ok(executedScenarioIds.size > 0);
  assert.deepEqual(executedScenarioIds, WORKERD_MAPPED_SCENARIO_IDS);
  assert.equal(new Set(EXPECTED_CONFORMANCE_SCENARIO_IDS).size, 93);
  assert.ok([...WORKERD_MAPPED_SCENARIO_IDS].every((scenario) =>
    EXPECTED_CONFORMANCE_SCENARIO_IDS.includes(scenario)
  ));
  const ledger = EXPECTED_CONFORMANCE_SCENARIO_IDS.map((scenario) =>
    executedScenarioIds.has(scenario)
      ? { scenario, satisfied: true }
      : { scenario, satisfied: false, reason: WORKERD_UNSATISFIED_REASON }
  );
  const satisfied = ledger.filter((entry) => entry.satisfied);
  const unsatisfied = ledger.filter((entry) => !entry.satisfied);
  const manifestHash = computeConformanceManifestHash(ledger.map((entry) => entry.scenario));

  assert.equal(ledger.length, 93);
  assert.equal(manifestHash, CONFORMANCE_MANIFEST_HASH);
  assert.equal(satisfied.length + unsatisfied.length, 93);
  assert.equal(satisfied.length, 15);
  assert.equal(unsatisfied.length, 78);
  assert.ok(
    unsatisfied.every(
      (entry) =>
        entry.reason?.code === 'WORKERD_SCENARIO_NOT_EXERCISED' &&
        entry.reason.message.length > 0
    )
  );
});
