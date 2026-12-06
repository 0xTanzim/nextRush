import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runAutocannonIsolated } from '../../drivers/autocannon-worker.js';

test('runAutocannonIsolated result exposes errors.timeout (singular) equal to errors.timeouts (plural)', async () => {
  const { createServer } = await import('node:net');
  const server = createServer((socket) => {
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  try {
    const result = await runAutocannonIsolated({ url: `http://127.0.0.1:${port}`, connections: 1, duration: '1s' });
    assert.equal(
      result.errors.timeout,
      result.errors.timeouts,
      'errors.timeout (singular, read by derivePublishable) must mirror errors.timeouts (plural)'
    );
    assert.equal(typeof result.errors.timeout, 'number');
  } finally {
    server.close();
  }
});

test('runAutocannonIsolated result always has a numeric errors.timeout field, even when zero', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => res.end('ok'));
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  try {
    const result = await runAutocannonIsolated({ url: `http://127.0.0.1:${port}`, connections: 1, duration: '1s' });
    assert.equal(typeof result.errors.timeout, 'number');
    assert.equal(result.errors.timeout, result.errors.timeouts);
  } finally {
    server.close();
  }
});
