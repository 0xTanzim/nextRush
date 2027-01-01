import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  buildEnvironmentFingerprint,
  diffEnvironmentFingerprints,
} from '../../core/environment-fingerprint.js';
import { ROOT_DIR } from '../../core/paths.js';
import { filterValidRuns, isInvalidRun } from '../../core/stats.js';
import { compareRuns } from '../../gates/compare-runs.js';
import { buildHistory } from '../../report/history.js';
import { STORED_REPORT_SCHEMA, validateStoredReport } from '../../report/report-validation.js';
import { buildScoreboard } from '../../report/scoreboard.js';

function makeV2Report({
  runId = '2026-01-01',
  mode,
  environmentFingerprint,
  results,
  publishable = true,
} = {}) {
  const configuration = {
    duration: '10s',
    connections: [64],
    threads: 2,
    runs: 3,
    pinCores: '0,1',
    clientPinCores: '2,3',
    placementStrength: 'cgroup_contained',
    environmentStart: { governors: ['performance'], turboDisabled: false },
    buildFreshness: { fingerprint: 'dist-fp' },
    suiteManifest: { suiteHash: 'suite-hash' },
    scenarios: ['hello-world'],
  };
  if (mode !== undefined) configuration.mode = mode;

  const report = {
    schemaVersion: STORED_REPORT_SCHEMA,
    runId,
    timestamp: `${runId}T00:00:00.000Z`,
    profile: 'standard',
    publishable,
    tool: 'wrk',
    system: {
      platform: 'linux',
      arch: 'x64',
      kernelVersion: '6.17.0',
      cpuModel: 'CPU A',
      cpuCores: 8,
      nodeVersion: 'v26.12.1',
      toolVersion: 'wrk 4.2.0',
      physicalCoreGroups: [[0, 1], [2, 3]],
      allowedCpuSet: [0, 1, 2, 3],
    },
    configuration,
    results: results ?? {
      'raw-node': {
        framework: 'Raw Node',
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                stats: { mean: 1000, stddev: 10, min: 990, max: 1010, cv: 1, values: [990, 1000, 1010] },
                latency: { p50: '1ms', p99: '2ms' },
                rssKb: 40000,
                runs: [{ requests: 1000, errors: { total: 0, nonOk: 0 } }],
                validRuns: 3,
                invalid: false,
              },
            },
          },
        },
      },
    },
  };
  if (environmentFingerprint !== undefined) {
    report.environmentFingerprint = environmentFingerprint;
  }
  return report;
}

test('isInvalidRun rejects runs marked INVALID_CONTAMINATED and filterValidRuns excludes them', () => {
  const contaminated = {
    requests: 100,
    rps: 1000,
    statusCodes: { 200: 100 },
    errors: {},
    evidence: { validity: { status: 'INVALID_CONTAMINATED', reasonCodes: ['SUSPEND_RESUME_CROSSED'] } },
  };
  const clean = {
    requests: 100,
    rps: 900,
    statusCodes: { 200: 100 },
    errors: {},
    evidence: { validity: { status: 'VALID', reasonCodes: [] } },
  };

  assert.equal(isInvalidRun({}, contaminated), true);
  assert.equal(isInvalidRun({}, clean), false);

  const filtered = filterValidRuns({}, [contaminated, clean]);
  assert.equal(filtered.valid.length, 1);
  assert.equal(filtered.anyInvalid, true);
  assert.equal(filtered.allInvalid, false);
  assert.equal(filtered.valid[0].rps, 900);
});

test('diffEnvironmentFingerprints treats mode mismatches and controlled-vs-missing as incomparable', () => {
  const fpControlled = buildEnvironmentFingerprint(makeV2Report({ mode: 'controlled' }));
  const fpDeveloper = buildEnvironmentFingerprint(makeV2Report({ mode: 'developer' }));
  const fpMissing = buildEnvironmentFingerprint(makeV2Report());

  const bothDiffer = diffEnvironmentFingerprints(fpControlled, fpDeveloper);
  assert.ok(bothDiffer.some((m) => m.field === 'mode' && m.reason === 'value_mismatch'));

  const controlledVsMissing = diffEnvironmentFingerprints(fpControlled, fpMissing);
  assert.ok(controlledVsMissing.some((m) => m.field === 'mode' && m.reason === 'missing_required'));

  const missingVsControlled = diffEnvironmentFingerprints(fpMissing, fpControlled);
  assert.ok(missingVsControlled.some((m) => m.field === 'mode' && m.reason === 'missing_required'));

  assert.deepEqual(diffEnvironmentFingerprints(fpMissing, fpMissing), []);
  assert.deepEqual(diffEnvironmentFingerprints(fpControlled, fpControlled), []);
});

test('compareRuns rejects controlled vs developer and marks INVALID_CONTAMINATED cells invalid', () => {
  const base = makeV2Report({ mode: 'controlled' });
  const devCand = makeV2Report({
    mode: 'developer',
    results: {
      'raw-node': {
        framework: 'Raw Node',
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                stats: { mean: 2000, stddev: 10, min: 1990, max: 2010, cv: 0.5, values: [1990, 2000, 2010] },
                invalid: false,
                evidence: { validity: { status: 'INVALID_CONTAMINATED', reasonCodes: ['SUSPEND_RESUME_CROSSED'] } },
              },
            },
          },
        },
      },
    },
  });

  const modeCmp = compareRuns(base, devCand);
  assert.equal(modeCmp.comparisonVerdict, 'INCOMPARABLE');
  assert.ok(modeCmp.mismatches.some((m) => m.field === 'mode'));

  const sameModeCand = makeV2Report({
    mode: 'controlled',
    results: devCand.results,
  });
  const contaminatedCmp = compareRuns(base, sameModeCand);
  assert.equal(contaminatedCmp.comparisonVerdict, 'COMPARABLE');
  assert.equal(contaminatedCmp.cells[0].verdict, 'invalid');
  assert.equal(contaminatedCmp.summary.invalid, 1);
  assert.equal(contaminatedCmp.summary.faster, 0);
});

test('check-regression marks INVALID_CONTAMINATED cells inconclusive and fails closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dab-check-reg-'));
  const baseDir = join(dir, 'base');
  const latestDir = join(dir, 'latest');
  spawnSync('mkdir', ['-p', baseDir, latestDir]);

  try {
    const base = makeV2Report({ mode: 'controlled' });
    const cand = makeV2Report({
      mode: 'controlled',
      results: {
        'raw-node': {
          framework: 'Raw Node',
          scenarios: {
            'hello-world': {
              concurrencyResults: {
                64: {
                  stats: { mean: 2000, values: [1990, 2000, 2010] },
                  latency: { p99: '1ms' },
                  rssKb: 40000,
                  runs: [{ requests: 1000, errors: { total: 0, nonOk: 0 } }],
                  invalid: false,
                  evidence: { validity: { status: 'INVALID_CONTAMINATED' } },
                },
              },
            },
          },
        },
      },
    });
    writeFileSync(join(baseDir, 'results.json'), JSON.stringify(base));
    writeFileSync(join(latestDir, 'results.json'), JSON.stringify(cand));

    const res = spawnSync(
      process.execPath,
      [join(ROOT_DIR, 'scripts/check-regression.js'), '--baseline', baseDir, '--latest', latestDir],
      { encoding: 'utf8' }
    );
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /invalid cell/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildScoreboard excludes INVALID_CONTAMINATED cells and single-run contaminated cells from winners', () => {
  const report = makeV2Report({
    results: {
      'raw-node': {
        framework: 'Raw Node',
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                stats: { mean: 2000, values: [2000] },
                runs: [{ requests: 1000, errors: {} }],
                evidence: { validity: { status: 'INVALID_CONTAMINATED' } },
              },
            },
          },
        },
      },
      'nextrush-node': {
        framework: 'NextRush v4',
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                stats: { mean: 1500, values: [1500] },
                runs: [
                  {
                    requests: 1000,
                    errors: {},
                    evidence: { validity: { status: 'INVALID_CONTAMINATED' } },
                  },
                ],
              },
            },
          },
        },
      },
      fastify: {
        framework: 'Fastify',
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                stats: { mean: 1000, values: [1000, 1010, 990] },
                runs: [{ requests: 1000, errors: {} }],
                validRuns: 3,
              },
            },
          },
        },
      },
    },
  });

  const sb = buildScoreboard(report);
  assert.equal(sb.cells['raw-node']['hello-world'][64], null);
  assert.equal(sb.cells['nextrush-node']['hello-world'][64], null);
  assert.equal(sb.winners['hello-world'].fwId, 'fastify');
});

test('buildHistory marks runs with missing environmentFingerprint as incomparable instead of checkmark', () => {
  const withFp = makeV2Report({
    runId: '2026-01-01',
    environmentFingerprint: { staticHash: 'hash-aaa' },
  });
  const missingFp = makeV2Report({
    runId: '2026-01-02',
    environmentFingerprint: null,
  });

  const md = buildHistory([withFp, missingFp]);
  assert.match(md, /`2026-01-01`.*✗ missing environment fingerprint/);
  assert.match(md, /`2026-01-02`.*✗ missing environment fingerprint/);
  assert.doesNotMatch(md, /\| ✓ \|/);
});

test('validateStoredReport rejects non-object environmentFingerprint when present', () => {
  const base = makeV2Report();
  assert.deepEqual(validateStoredReport(base), []);
  assert.deepEqual(validateStoredReport({ ...base, environmentFingerprint: { staticHash: 'abc' } }), []);

  for (const bad of [null, [], 'hash', 123, true]) {
    const problems = validateStoredReport({ ...base, environmentFingerprint: bad });
    assert.ok(problems.some((p) => p.field === 'environmentFingerprint'));
  }
});
