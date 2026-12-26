import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { getFreePort, killProcessGroup, raceReady, spawnDetached } from '../../exec/process-supervisor.js';
import { decideVerdict } from '../../../scripts/perf-loop.mjs';
import { formatMitataEnvelope } from '../../../suites/micro/mitata-contract.mjs';

test('lifecycle: raceReady fails fast on startup crash and leaves zero orphan process', async () => {
  const port = await getFreePort('127.0.0.1');
  const child = spawnDetached(process.execPath, ['-e', 'process.stderr.write("boom\\n"); process.exit(1);'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (d) => { stderr += d.toString(); });
  await assert.rejects(
    () => raceReady({ child, url: `http://127.0.0.1:${port}/`, timeoutMs: 3000, pollIntervalMs: 30, getStderr: () => stderr }),
    /exited|boom/i
  );
  await killProcessGroup(child, 300);
  assert.throws(() => process.kill(child.pid, 0), 'child process must not remain alive');
});

test('lifecycle: port-in-use causes server startup failure and clean teardown', async () => {
  const blocker = createServer((_req, res) => res.end('busy'));
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const busyPort = blocker.address().port;
  const child = spawnDetached(
    process.execPath,
    ['-e', `import('node:http').then(({ createServer }) => createServer((_, r) => r.end('x')).listen(${busyPort}, '127.0.0.1'))`],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  let stderr = '';
  child.stderr?.on('data', (d) => { stderr += d.toString(); });
  try {
    await new Promise((resolveExit) => {
      const t = setTimeout(resolveExit, 2000);
      child.once('exit', () => { clearTimeout(t); resolveExit(); });
    });
    assert.notEqual(child.exitCode, 0, 'binding an occupied port must fail');
    assert.match(stderr, /EADDRINUSE/i);
  } finally {
    await killProcessGroup(child, 300);
    blocker.close();
  }
});

test('correctness under load: server returns exact status, body, and byte length across concurrent requests', async () => {
  const expectedBody = JSON.stringify({ status: 'ok', payload: 'nextrush-lifecycle-check' });
  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(expectedBody)) });
    res.end(expectedBody);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const responses = await Promise.all(
      Array.from({ length: 25 }, async () => {
        const resp = await fetch(`http://127.0.0.1:${port}/health`);
        const text = await resp.text();
        return { status: resp.status, text, bytes: Buffer.byteLength(text) };
      })
    );
    for (const r of responses) {
      assert.equal(r.status, 200);
      assert.equal(r.text, expectedBody);
      assert.equal(r.bytes, Buffer.byteLength(expectedBody));
    }
  } finally {
    srv.close();
  }
});

test('decideVerdict returns NO_DETECTED_EFFECT for A/A null and INCONCLUSIVE when underpowered', () => {
  const aaNull = decideVerdict({
    oraclePassed: true,
    oracleMetaValid: true,
    durSec: 30,
    warmSec: 15,
    ciLowPct: -0.8,
    ciHighPct: 0.9,
    medianDiffPct: 0.1,
    thresholdPct: 2.0,
    higherIsBetter: false,
    wilcoxonPValue: 0.85,
    pairCount: 8,
  });
  assert.equal(aaNull, 'NO_DETECTED_EFFECT');

  const underpowered = decideVerdict({
    oraclePassed: true,
    oracleMetaValid: true,
    durSec: 30,
    warmSec: 15,
    ciLowPct: -6.0,
    ciHighPct: -2.5,
    medianDiffPct: -4.0,
    thresholdPct: 2.0,
    higherIsBetter: false,
    wilcoxonPValue: 0.0625,
    pairCount: 5,
    requireFormalWilcoxon: true,
  });
  assert.equal(underpowered, 'INCONCLUSIVE');
});

test('mitata contract tags microbenchmark outputs DIAGNOSTIC_ONLY with MetricEnvelope', () => {
  const out = formatMitataEnvelope({
    name: 'router.find.static',
    medianNs: 42.5,
    p99Ns: 118.2,
    runtime: 'node',
    runtimeVersion: process.version,
  });
  assert.equal(out.evidenceTier, 'DIAGNOSTIC_ONLY');
  assert.equal(out.envelope.status, 'measured');
  assert.equal(out.envelope.unit, 'ns');
  assert.equal(out.envelope.value, 42.5);
  assert.ok(out.envelope.limitations.includes('microbenchmark_not_wire_verdict'));
});
