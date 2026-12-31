import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { atomicWriteFileSync } from '../../core/fsx.js';
import {
  ENVIRONMENT_FINGERPRINT_VERSION,
  buildEnvironmentFingerprint,
  compareSchemaCompatibility,
  diffEnvironmentFingerprints,
} from '../../core/environment-fingerprint.js';
import { METRIC_STATUS, createMetricEnvelope, isValidMetricEnvelope } from '../../core/metric-status.js';
import { compareRuns } from '../../gates/compare-runs.js';
import { withRecomputedPublishable } from '../../gates/publishable.js';
import { diffFingerprints, throughputFingerprint } from '../../gates/regression-gate.js';
import {
  LEGACY_REPORT_SCHEMA_V1,
  STORED_REPORT_SCHEMA,
  validateStoredReport,
} from '../../report/report-validation.js';

const tmpDirs = [];
function makeTmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

function makeV2Report(overrides = {}) {
  const base = {
    schemaVersion: STORED_REPORT_SCHEMA,
    runId: '2026-12-21T06-00-00',
    timestamp: '2026-12-21T06:00:00.000Z',
    profile: 'quick',
    publishable: false,
    publishableReason: 'diagnostic run',
    tool: 'wrk',
    system: {
      platform: 'linux',
      arch: 'x64',
      kernelVersion: '6.17.0',
      cpuModel: 'Test CPU',
      cpuCores: 8,
      nodeVersion: 'v22.0.0',
      toolVersion: 'wrk 4.2.0',
      physicalCoreGroups: [[2, 3], [0, 1]],
      allowedCpuSet: [3, 1, 2, 0],
    },
    configuration: {
      profile: 'quick',
      duration: '10s',
      connections: [256, 64],
      threads: 2,
      pinCores: '0,1',
      clientPinCores: '2,3',
      placementStrength: 'cgroup_contained',
      environmentStart: {
        governors: ['powersave', 'performance'],
        turboDisabled: false,
        hostLoadAvg: 0.4,
      },
      buildFreshness: { fingerprint: 'dist-abc123' },
      suiteManifest: { suiteHash: 'suite-abc123' },
    },
    results: {
      'nextrush-node': {
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                connections: 64,
                validRuns: 3,
                invalid: false,
                stats: { mean: 10000, stddev: 50, min: 9950, max: 10050, cv: 0.5, values: [9950, 10000, 10050] },
                latency: { p50: '1.0ms', p99: '2.0ms' },
              },
            },
          },
        },
      },
    },
  };
  return structuredClone({ ...base, ...overrides });
}

test('buildEnvironmentFingerprint canonicalizes key and array order deterministically', () => {
  const a = makeV2Report();
  const b = makeV2Report();
  b.configuration.environmentStart.governors = ['performance', 'powersave'];
  b.configuration.connections = [64, 256];
  b.system.physicalCoreGroups = [[0, 1], [2, 3]];
  b.system.allowedCpuSet = [0, 1, 2, 3];

  const fpA = buildEnvironmentFingerprint(a);
  const fpB = buildEnvironmentFingerprint(b);

  assert.equal(fpA.fingerprintVersion, ENVIRONMENT_FINGERPRINT_VERSION);
  assert.deepEqual(fpA.required.governors, ['performance', 'powersave']);
  assert.deepEqual(fpA.required.connections, [64, 256]);
  assert.deepEqual(fpA.required.physicalCoreGroups, [[0, 1], [2, 3]]);
  assert.deepEqual(fpA.required.allowedCpuSet, [0, 1, 2, 3]);
  assert.equal(fpA.staticHash, fpB.staticHash);
  assert.deepEqual(diffEnvironmentFingerprints(fpA, fpB), []);
});

test('governor and pin mismatches produce explicit mismatches and INCOMPARABLE verdict with no faster/slower', () => {
  const base = makeV2Report();
  base.configuration.environmentStart.governors = ['powersave'];
  base.configuration.pinCores = '0,1';
  base.configuration.clientPinCores = '1,2';

  const cand = makeV2Report({ runId: '2026-12-21T06-05-00' });
  cand.configuration.environmentStart.governors = ['performance'];
  cand.configuration.pinCores = '0,1';
  cand.configuration.clientPinCores = '2,3';
  cand.results['nextrush-node'].scenarios['hello-world'].concurrencyResults[64].stats = {
    mean: 15000,
    stddev: 50,
    min: 14950,
    max: 15050,
    cv: 0.3,
    values: [14950, 15000, 15050],
  };

  const cmp = compareRuns(base, cand);
  assert.equal(cmp.comparisonVerdict, 'INCOMPARABLE');
  assert.equal(cmp.summary.faster, 0);
  assert.equal(cmp.summary.slower, 0);
  assert.equal(cmp.cells.length, 0);
  const mismatchFields = cmp.mismatches.map((m) => m.field);
  assert.ok(mismatchFields.includes('governors'));
  assert.ok(mismatchFields.includes('clientPinCores'));

  const regMismatches = diffFingerprints(throughputFingerprint(base), throughputFingerprint(cand));
  const regFields = regMismatches.map((m) => m.field);
  assert.ok(regFields.includes('governors'));
  assert.ok(regFields.includes('clientPinCores'));
});

test('missing required fingerprint fields fail closed and never compare equal', () => {
  const a = makeV2Report();
  const b = makeV2Report();
  delete a.configuration.environmentStart.governors;
  delete b.configuration.environmentStart.governors;
  delete a.configuration.clientPinCores;
  delete b.configuration.clientPinCores;

  const fpA = buildEnvironmentFingerprint(a);
  const fpB = buildEnvironmentFingerprint(b);
  assert.ok(fpA.missingRequired.includes('governors'));
  assert.ok(fpA.missingRequired.includes('clientPinCores'));

  const diff = diffEnvironmentFingerprints(fpA, fpB);
  assert.ok(diff.some((m) => m.field === 'governors' && m.reason === 'missing_required'));
  assert.ok(diff.some((m) => m.field === 'clientPinCores' && m.reason === 'missing_required'));
});

test('legacy v1 and missing schemaVersion are rejected everywhere including withRecomputedPublishable and compareRuns', () => {
  const v1 = makeV2Report({ schemaVersion: LEGACY_REPORT_SCHEMA_V1 });
  const missing = makeV2Report();
  delete missing.schemaVersion;
  const v2 = makeV2Report();

  assert.equal(compareSchemaCompatibility(v1, v2).compatible, false);
  assert.equal(compareSchemaCompatibility(v1, v2).code, 'E_INCOMPARABLE_SCHEMA_V1');

  const v1Problems = validateStoredReport(v1);
  assert.ok(v1Problems.some((p) => p.field === 'schemaVersion' && p.message.includes('v1')));
  assert.ok(validateStoredReport(missing).some((p) => p.field === 'schemaVersion'));

  const pubV1 = withRecomputedPublishable(v1);
  assert.equal(pubV1.publishable, false);
  const pubMissing = withRecomputedPublishable(missing);
  assert.equal(pubMissing.publishable, false);
  assert.match(pubMissing.publishableReason, /schemaVersion/i);

  const cmpV1 = compareRuns(v1, v2);
  assert.equal(cmpV1.comparisonVerdict, 'INCOMPARABLE');
  assert.equal(cmpV1.schemaCompatibility.code, 'E_INCOMPARABLE_SCHEMA_V1');
});

test('CLI compare-runs and check-regression exit 3 on v1 even with --allow-mismatch', () => {
  const dir = makeTmp('dab-cli-v1-');
  const baseDir = join(dir, 'base');
  const candDir = join(dir, 'cand');
  mkdirSync(baseDir, { recursive: true });
  mkdirSync(candDir, { recursive: true });
  writeFileSync(join(baseDir, 'results.json'), JSON.stringify(makeV2Report({ schemaVersion: LEGACY_REPORT_SCHEMA_V1 })));
  writeFileSync(join(candDir, 'results.json'), JSON.stringify(makeV2Report()));

  let cmpExit = 0;
  try {
    execFileSync(process.execPath, ['scripts/compare-runs.js', '--a', baseDir, '--b', candDir, '--json'], {
      cwd: join(import.meta.dirname, '../../..'),
      encoding: 'utf8',
    });
  } catch (err) {
    cmpExit = err.status;
  }
  assert.equal(cmpExit, 3);

  let regExit = 0;
  try {
    execFileSync(
      process.execPath,
      ['scripts/check-regression.js', '--baseline', baseDir, '--latest', candDir, '--allow-mismatch'],
      {
        cwd: join(import.meta.dirname, '../../..'),
        encoding: 'utf8',
      }
    );
  } catch (err) {
    regExit = err.status;
  }
  assert.equal(regExit, 3);
});

test('isFiniteMetricValue / createMetricEnvelope rejects booleans, blank strings, and nested non-finite values', () => {
  assert.throws(() => createMetricEnvelope({ name: 'bad_bool', status: METRIC_STATUS.MEASURED, value: true }));
  assert.throws(() => createMetricEnvelope({ name: 'bad_str', status: METRIC_STATUS.MEASURED, value: '   ' }));
  assert.throws(() => createMetricEnvelope({ name: 'bad_nested', status: METRIC_STATUS.MEASURED, value: { a: Number.NaN } }));
  assert.throws(() => createMetricEnvelope({ name: 'bad_inf', status: METRIC_STATUS.MEASURED, value: [1, Number.POSITIVE_INFINITY] }));
  assert.throws(() => createMetricEnvelope({ name: 'bad_undef', status: METRIC_STATUS.MEASURED, value: { a: undefined } }));

  assert.equal(
    isValidMetricEnvelope({
      schemaVersion: 1,
      name: 'tampered',
      status: METRIC_STATUS.MEASURED,
      value: { nested: Number.NaN },
    }),
    false
  );
  const good = createMetricEnvelope({ name: 'good', status: METRIC_STATUS.MEASURED, value: { a: 1, b: 'ok' } });
  assert.equal(isValidMetricEnvelope(good), true);
});

test('atomicWriteFileSync writes file cleanly without leftover temp files', () => {
  const dir = makeTmp('dab-atomic-');
  const file = join(dir, 'results.json');
  atomicWriteFileSync(file, '{"ok":true}\n');
  assert.equal(readFileSync(file, 'utf8'), '{"ok":true}\n');
  assert.deepEqual(readdirSync(dir), ['results.json']);
  assert.ok(existsSync(file));
});
