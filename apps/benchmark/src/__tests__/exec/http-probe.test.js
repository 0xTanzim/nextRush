import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';

import { probeChunkedJson, probeHttp } from '../../exec/http-probe.js';
import { MULTIBYTE_NAME, checkMultibyteFidelity } from '../../measure/parity.js';

const servers = [];
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

function listen(handler, { keepAliveTimeout = 5000 } = {}) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.keepAliveTimeout = keepAliveTimeout;
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

test('the probe asks for a keep-alive connection, the wire form every benchmark request uses', async () => {
  let seen;
  const port = await listen((req, res) => {
    seen = req.headers.connection;
    res.end('ok');
  });
  const res = await probeHttp(port, { method: 'GET', path: '/' });
  assert.equal(seen, 'keep-alive');
  assert.equal(res.headers.connection, 'keep-alive');
  assert.equal(res.headers['keep-alive'], 'timeout=5');
});

test('a server that advertises a different idle window is visible in the probed headers', async () => {
  const port = await listen((req, res) => res.end('ok'), { keepAliveTimeout: 72000 });
  const res = await probeHttp(port, { method: 'GET', path: '/' });
  assert.equal(res.headers['keep-alive'], 'timeout=72');
});

test('probeChunkedJson sends the body one byte at a time without a Content-Length', async () => {
  let observed;
  const port = await listen((req, res) => {
    const parts = [];
    req.on('data', (chunk) => parts.push(chunk.length));
    req.on('end', () => {
      observed = { length: req.headers['content-length'], encoding: req.headers['transfer-encoding'], parts };
      res.end('{}');
    });
  });
  await probeChunkedJson(port, '/users', '{"a":"é"}');
  assert.equal(observed.length, undefined);
  assert.equal(observed.encoding, 'chunked');
  assert.ok(observed.parts.length > 3, `expected the body to arrive in pieces, got ${observed.parts}`);
});

test('a server that decodes the body per chunk corrupts the name, and the fidelity check says so', () => {
  const intact = JSON.stringify({ success: true, user: { name: MULTIBYTE_NAME } });
  assert.deepEqual(checkMultibyteFidelity('good', { status: 200, body: intact }), []);

  const corrupt = JSON.stringify({ success: true, user: { name: MULTIBYTE_NAME.replace(/\u{1F680}/u, '\uFFFD\uFFFD') } });
  const problems = checkMultibyteFidelity('bad', { status: 200, body: corrupt });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^bad · multibyte-body: the echoed name /);
});

test('a non-200 or non-JSON answer to the multibyte probe is reported rather than thrown', () => {
  assert.match(checkMultibyteFidelity('a', { status: 400, body: '{}' })[0], /a · multibyte-body: status 400/);
  assert.match(checkMultibyteFidelity('a', { status: 200, body: 'nope' })[0], /not JSON/);
});
