import assert from 'node:assert/strict';
import { test } from 'node:test';

import { derivePublishable } from '../../gates/publishable.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { invocationBlockers } from '../../gates/publish-mode.js';
import { parseOhaJson } from '../../drivers/oha.js';
import { computeTmaL1FromParts, parsePerfStatCsv } from '../../measure/perf-stat.js';
import { passesSweepSlo } from '../../../scripts/xray/pass-wire.mjs';
import { decideVerdict, evaluateEnvironmentHealth } from '../../../scripts/perf-loop/verdict.mjs';
import { rawRequest } from '../../../suites/dev-check/lib/raw-http.mjs';
import { makePublishableConfig } from './publishable-fixtures.js';
import net from 'node:net';

const validCell = (mean = 10000, validRuns = 8) => ({
  stats: { mean },
  validRuns,
  invalid: false,
  allInvalid: false,
  runs: Array.from({ length: validRuns }, () => ({ rps: mean, clientCpu: { busyPct: 30 }, errors: { timeout: 0 } })),
});

test('publishable rejects empty framework shells without measurements', () => {
  const outcome = derivePublishable(makePublishableConfig(), { 'nextrush-node': {}, hono: {} });
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /zero measured frameworks/i);
});

test('publishable rejects missing required scenario or concurrency cell against config plan', () => {
  const cfg = makePublishableConfig({ scenarios: ['hello-world'], connections: [64, 256], runs: 8 });
  const missingConn = {
    'nextrush-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: validCell() } } } },
  };
  const r1 = derivePublishable(cfg, missingConn);
  assert.equal(r1.publishable, false);
  assert.match(r1.reason, /missing required cell/i);

  const missingSc = {
    'nextrush-node': { scenarios: { 'json-serialization': { concurrencyResults: { 64: validCell(), 256: validCell() } } } },
  };
  const r2 = derivePublishable(cfg, missingSc);
  assert.equal(r2.publishable, false);
  assert.match(r2.reason, /missing required scenario/i);
});

test('publishable rejects cells with fewer validRuns than configured, failed warmup, or allInvalid competitor', () => {
  const cfg = makePublishableConfig({ positionControl: 'rotated', runs: 3 });
  const lowValid = {
    'nextrush-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: validCell(10000, 1) } } } },
  };
  assert.equal(derivePublishable(cfg, lowValid).publishable, false);

  const badWarmup = {
    'nextrush-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: { ...validCell(), warmup: { failed: true } } } } } },
  };
  assert.equal(derivePublishable(cfg, badWarmup).publishable, false);

  const failedComp = {
    'nextrush-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: validCell() } } } },
    hono: { scenarios: { 'hello-world': { concurrencyResults: { 64: { allInvalid: true, stats: null, validRuns: 0 } } } } },
  };
  assert.equal(derivePublishable(cfg, failedComp).publishable, false);
});

test('publishable rejects runs whose end-of-run host load exceeded ceiling', () => {
  const cfg = makePublishableConfig({ environmentEnd: { hostLoadAvg: 2.5 } });
  const res = {
    'nextrush-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: validCell() } } } },
  };
  const outcome = derivePublishable(cfg, res);
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /end=2\.5/);
});

test('classifyEvidenceTier rejects HTTP response errors passed via wireResponseIssues', () => {
  const tier = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    hostLoadAvg: 0.2,
    clientCpuPeaks: [25],
    wireResponseIssues: ['OHA unexpected non-2xx responses (10)'],
  });
  assert.equal(tier.tier, 'INVALID');
  assert.match(tier.reasons.join(' '), /non-2xx/);
});

test('OHA invalid/missing/empty distributions and array histogram fail closed through passesSweepSlo', () => {
  const missing = parseOhaJson({ summary: { requestsPerSec: 20, total: 5 }, responseTimeHistogramSuccessful: { '0.001': 100 } }, { sloMs: 5 });
  assert.equal(missing.rates.goodputRps.status, 'failed');
  assert.equal(missing.rates.goodputRps.value, null);
  assert.equal(missing.distributionIntegrity.valid, false);
  assert.equal(passesSweepSlo({
    p95Ms: 1,
    goodputRps: 20,
    goodputStatus: 'measured',
    offeredRate: 20,
    distributionIntegrityValid: missing.distributionIntegrity.valid,
    missingStatusDist: missing.distributionIntegrity.missingStatusDist,
    missingErrorDist: missing.distributionIntegrity.missingErrorDist,
    clientCpuPct: 20,
    saturated: false,
  }), false);

  const emptyStatus = parseOhaJson({ summary: { requestsPerSec: 20, total: 5 }, statusCodeDistribution: {}, errorDistribution: {} });
  assert.equal(emptyStatus.distributionIntegrity.emptyStatusDist, true);
  assert.equal(emptyStatus.distributionIntegrity.valid, false);

  const arrayHist = parseOhaJson({ summary: { requestsPerSec: 20, total: 5 }, statusCodeDistribution: { '200': 1 }, errorDistribution: {}, responseTimeHistogramSuccessful: [1] });
  assert.equal(arrayHist.successHistogram, null);

  const smallTol = parseOhaJson({ summary: { requestsPerSec: 1, total: 1 }, statusCodeDistribution: { '200': 1 }, errorDistribution: {}, responseTimeHistogramSuccessful: { '0.001': 6 } }, { sloMs: 5 });
  assert.equal(smallTol.rates.goodputRps.status, 'failed');

  const descPct = parseOhaJson({ summary: { requestsPerSec: 1, total: 1 }, statusCodeDistribution: { '200': 1 }, errorDistribution: {}, latencyPercentiles: { p50: 0.05, p95: 0.01 } });
  assert.equal(descPct.distributionIntegrity.latencyPercentilesValid, false);
  assert.equal(descPct.distributionIntegrity.valid, false);
});

test('perf-loop verdict rejects missing host telemetry in CI and <8 pairs under formal Wilcoxon', () => {
  assert.equal(evaluateEnvironmentHealth({ mode: 'ci', loadNow: null }).envInvalid, true);
  assert.equal(
    decideVerdict({
      oraclePassed: true,
      oracleMetaValid: true,
      durSec: 30,
      warmSec: 15,
      ciLowPct: 5,
      ciHighPct: 10,
      medianDiffPct: 7,
      requireFormalWilcoxon: true,
      pairCount: 5,
      wilcoxonPValue: 0.01,
    }),
    'INCONCLUSIVE'
  );
});

test('hybrid PMU preserves core and atom counters and rejects impossible TMA percentages', () => {
  const hyb = parsePerfStatCsv('1000,,cpu_core/cycles:u/,1000,100.00,,\n200,,cpu_atom/cycles:u/,1000,100.00,,', 100);
  assert.equal(hyb.events.cycles.scaledCount, 1000);
  assert.equal(hyb.events['cpu_atom/cycles'].scaledCount, 200);

  const tmaBad = computeTmaL1FromParts(
    { tmaRaw: { clk: 100, issued: 100, retired: 400 }, minMuxPct: 100 },
    { tmaRaw: { clk: 100, notDelivered: 500, recovery: 0 }, minMuxPct: 100 }
  );
  assert.equal(tmaBad, null);
});

test('rawRequest rejects malformed chunked framing instead of falling back to raw wire bytes', async () => {
  const srv = net.createServer((s) => {
    s.end('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nZZ\r\nFAKE\r\n0\r\n\r\n');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const raw = await rawRequest(srv.address().port, { target: '/' });
    assert.equal(raw.status, 0);
    assert.equal(raw.protocolError, 'malformed_chunked_encoding');
  } finally {
    srv.close();
  }
});

test('publish-mode rejects NODE_OPTIONS and BUN_OPTIONS env injection', () => {
  const blockers = invocationBlockers(
    { publish: true },
    { profileName: 'modern', baseProfile: { publishable: true }, options: [], env: { NODE_OPTIONS: '--require /tmp/evil.js' } }
  );
  assert.ok(blockers.some((b) => b.code === 'E_PUBLISH_OVERRIDE' && b.message.includes('NODE_OPTIONS')));
});
