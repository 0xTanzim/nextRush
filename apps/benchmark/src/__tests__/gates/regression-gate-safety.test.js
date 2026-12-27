import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { allocFingerprint, diffFingerprints, throughputFingerprint } from '../../gates/regression-gate.js';
import { resolveLatestHarnessFile } from '../../gates/alloc-regression.js';
import { ROOT_DIR } from '../../core/paths.js';
import { STORED_REPORT_SCHEMA } from '../../report/report-validation.js';

const SYSTEM = {
  platform: 'linux',
  arch: 'x64',
  kernelVersion: '6.17.0',
  cpuModel: 'Intel(R) Core(TM) i5-8300H',
  cpuCores: 8,
  nodeVersion: 'v26.12.1',
  toolVersion: 'wrk 4.2.0',
  physicalCoreGroups: [[0, 1], [2, 3]],
  allowedCpuSet: [0, 1, 2, 3],
};

function throughputReport({ mean = 1000, framework = 'raw-node', scenario = 'hello-world', conn = 256, system = SYSTEM, tool = 'wrk' } = {}) {
  return {
    schemaVersion: STORED_REPORT_SCHEMA,
    runId: 'gate-test-run',
    profile: 'standard',
    publishable: false,
    tool,
    system,
    configuration: {
      runs: 3,
      connections: [64, 256],
      duration: '10s',
      threads: 2,
      pinCores: '0,1',
      clientPinCores: '2,3',
      placementStrength: 'cgroup_contained',
      environmentStart: { governors: ['performance'], turboDisabled: false },
      buildFreshness: { fingerprint: 'dist-fp' },
      suiteManifest: { suiteHash: 'suite-hash' },
    },
    results: {
      [framework]: {
        scenarios: {
          [scenario]: {
            concurrencyResults: {
              [conn]: {
                stats: { mean },
                latency: { p99: '1.00ms' },
                rssKb: 45000,
                runs: [{ errors: { total: 0, nonOk: 0 }, requests: 1000 }],
              },
            },
          },
        },
      },
    },
  };
}

function withReports(baseline, latest, fn) {
  const baselineDir = mkdtempSync(join(tmpdir(), 'bench-gate-baseline-'));
  const latestDir = mkdtempSync(join(tmpdir(), 'bench-gate-latest-'));
  writeFileSync(join(baselineDir, 'results.json'), JSON.stringify(baseline));
  writeFileSync(join(latestDir, 'results.json'), JSON.stringify(latest));
  try {
    return fn({ baselineDir, latestDir });
  } finally {
    rmSync(baselineDir, { recursive: true, force: true });
    rmSync(latestDir, { recursive: true, force: true });
  }
}

function checkRegression(args) {
  return spawnSync(process.execPath, [join(ROOT_DIR, 'scripts/check-regression.js'), ...args], { encoding: 'utf8' });
}

test('control: matching fingerprints and a real comparison return ADVISORY_NON_PUBLISHABLE (exit 3) for non-publishable fixtures', () => {
  withReports(throughputReport(), throughputReport({ mean: 990 }), ({ baselineDir, latestDir }) => {
    const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir]);
    assert.equal(result.status, 3, result.stderr + result.stdout);
    assert.match(result.stdout, /Compared 1 data point/);
    assert.match(result.stderr, /ADVISORY_NON_PUBLISHABLE/);
  });
});

test('control: a real drop beyond tolerance still fails with exit 1', () => {
  withReports(throughputReport(), throughputReport({ mean: 500 }), ({ baselineDir, latestDir }) => {
    const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /regression/i);
  });
});

test('M1: a comparison that shares no cells fails closed instead of reporting "no regressions"', () => {
  withReports(throughputReport({ scenario: 'hello-world' }), throughputReport({ scenario: 'json-serialize' }), ({ baselineDir, latestDir }) => {
    const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /no data points|compared nothing|zero/i);
    assert.doesNotMatch(result.stdout, /No regressions/);
  });
});

for (const bad of ['abc', '', '-0.1', '1.5', 'NaN', '10%']) {
  test(`M6: --tolerance ${JSON.stringify(bad)} is rejected with exit 2 instead of disabling the gate`, () => {
    withReports(throughputReport(), throughputReport({ mean: 1 }), ({ baselineDir, latestDir }) => {
      const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir, `--tolerance=${bad}`]);
      assert.equal(result.status, 2, `a 99.9% drop must not pass.\n${result.stdout}${result.stderr}`);
      assert.match(result.stderr, /tolerance/i);
    });
  });
}

test('M6: a bare --tolerance with no value is a usage error', () => {
  withReports(throughputReport(), throughputReport(), ({ baselineDir, latestDir }) => {
    assert.equal(checkRegression(['--baseline', baselineDir, '--latest', latestDir, '--tolerance']).status, 2);
  });
});

test('M6: tolerance 0 and tolerance 1 are valid boundaries', () => {
  withReports(throughputReport(), throughputReport(), ({ baselineDir, latestDir }) => {
    assert.equal(checkRegression(['--baseline', baselineDir, '--latest', latestDir, '--tolerance', '0']).status, 3);
    assert.equal(checkRegression(['--baseline', baselineDir, '--latest', latestDir, '--tolerance', '1']).status, 3);
  });
});

test('G5: reports measured with different load generators are refused with exit 3', () => {
  withReports(throughputReport({ tool: 'wrk' }), throughputReport({ tool: 'oha' }), ({ baselineDir, latestDir }) => {
    const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir]);
    assert.equal(result.status, 3, result.stdout + result.stderr);
    assert.match(result.stderr, /tool/);
    assert.match(result.stderr, /wrk/);
    assert.match(result.stderr, /oha/);
  });
});

test('G5: reports from different runtimes, CPUs or tool versions are refused with exit 3', () => {
  for (const [field, value] of [
    ['nodeVersion', 'v26.7.0'],
    ['cpuModel', 'AMD EPYC'],
    ['toolVersion', 'wrk 4.0.0'],
    ['platform', 'darwin'],
  ]) {
    withReports(throughputReport(), throughputReport({ system: { ...SYSTEM, [field]: value } }), ({ baselineDir, latestDir }) => {
      const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir]);
      assert.equal(result.status, 3, `${field}: ${result.stdout}${result.stderr}`);
      assert.match(result.stderr, new RegExp(field));
    });
  }
});

test('G5: a report with no recorded environment cannot be compared and fails closed with exit 3', () => {
  withReports(throughputReport({ system: null }), throughputReport({ system: null }), ({ baselineDir, latestDir }) => {
    const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir]);
    assert.equal(result.status, 3);
    assert.match(result.stderr, /not recorded/);
  });
});

test('G5: --allow-mismatch downgrades a fingerprint mismatch to a warning for diagnostic comparisons', () => {
  withReports(throughputReport({ tool: 'wrk' }), throughputReport({ tool: 'oha' }), ({ baselineDir, latestDir }) => {
    const result = checkRegression(['--baseline', baselineDir, '--latest', latestDir, '--allow-mismatch']);
    assert.equal(result.status, 3, result.stdout + result.stderr);
    assert.match(result.stderr, /mismatch/i);
    assert.match(result.stderr, /ADVISORY_NON_PUBLISHABLE/);
  });
});

test('G7: check-regression rejects an unknown flag with exit 2', () => {
  assert.equal(checkRegression(['--tolerence', '0.1']).status, 2);
});

test('diffFingerprints reports each differing field once, in a stable order', () => {
  const diff = diffFingerprints(
    throughputFingerprint(throughputReport()),
    throughputFingerprint(throughputReport({ tool: 'oha', system: { ...SYSTEM, nodeVersion: 'v26.7.0' } }))
  );
  assert.deepEqual(
    diff.map((entry) => entry.field),
    ['tool', 'nodeVersion']
  );
});

const ALLOC_BASE = {
  node: 'v26.12.1',
  method: 'gross-allocation (no mid-loop GC; heapUsed delta / N)',
  runs: 5,
  requestsPerRun: 50000,
  maxSemiSpaceSizeMB: 256,
  variants: { 'native-hello': { mean: 568, cv: 2.5 } },
};

function allocWorkspace(baseline, latest, { latestName = 'native-hello-alloc-2026-12-06T10-00-00' } = {}) {
  const resultsDir = mkdtempSync(join(tmpdir(), 'bench-alloc-'));
  mkdirSync(join(resultsDir, 'baseline'), { recursive: true });
  writeFileSync(join(resultsDir, 'baseline', 'native-hello-alloc.json'), JSON.stringify(baseline));
  if (latest) {
    mkdirSync(join(resultsDir, latestName), { recursive: true });
    writeFileSync(join(resultsDir, latestName, 'native-hello-alloc.json'), JSON.stringify(latest));
  }
  return resultsDir;
}

function checkAlloc(resultsDir, extra = []) {
  return spawnSync(
    process.execPath,
    [join(ROOT_DIR, 'suites/alloc/check-alloc-regression.js'), '--harness', 'native-hello-alloc', '--results-dir', resultsDir, ...extra],
    { encoding: 'utf8' }
  );
}

test('G5: the alloc gate finds the report the producer actually writes (results/<harness>-<ts>/<harness>.json)', () => {
  const dir = allocWorkspace(ALLOC_BASE, ALLOC_BASE);
  try {
    const result = checkAlloc(dir);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /No allocation regressions/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('G5: with several timestamped runs the alloc gate reads the newest one', () => {
  const dir = allocWorkspace(ALLOC_BASE, ALLOC_BASE, { latestName: 'native-hello-alloc-2026-12-01T00-00-00' });
  mkdirSync(join(dir, 'native-hello-alloc-2026-12-06T00-00-00'));
  writeFileSync(
    join(dir, 'native-hello-alloc-2026-12-06T00-00-00', 'native-hello-alloc.json'),
    JSON.stringify({ ...ALLOC_BASE, variants: { 'native-hello': { mean: 2000, cv: 1 } } })
  );
  try {
    assert.equal(checkAlloc(dir).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('G5: resolveLatestHarnessFile names where it looked when there is no report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-alloc-empty-'));
  try {
    assert.throws(() => resolveLatestHarnessFile(dir, 'native-hello-alloc'), /native-hello-alloc-\*/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('M1: an alloc comparison that shares no metrics fails closed with exit 1', () => {
  const dir = allocWorkspace(ALLOC_BASE, { ...ALLOC_BASE, variants: { other: { mean: 1, cv: 1 } } });
  try {
    const result = checkAlloc(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout, /No allocation regressions/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('M6: an invalid alloc tolerance is rejected with exit 2', () => {
  const dir = allocWorkspace(ALLOC_BASE, { ...ALLOC_BASE, variants: { 'native-hello': { mean: 99999, cv: 1 } } });
  try {
    for (const bad of ['abc', '-1', '2']) {
      assert.equal(checkAlloc(dir, [`--tolerance=${bad}`]).status, 2, `tolerance ${bad}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('G5: an alloc baseline taken on another Node version is refused with exit 3, and --allow-mismatch stays diagnostic exit 3', () => {
  const dir = allocWorkspace({ ...ALLOC_BASE, node: 'v26.7.0' }, ALLOC_BASE);
  try {
    const refused = checkAlloc(dir);
    assert.equal(refused.status, 3, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /node/);
    assert.match(refused.stderr, /v26\.7\.0/);
    const advisory = checkAlloc(dir, ['--allow-mismatch']);
    assert.equal(advisory.status, 3, advisory.stdout + advisory.stderr);
    assert.match(advisory.stderr, /ADVISORY_ENV_MISMATCH/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('G5: allocFingerprint covers the runtime and the method parameters that change the numbers', () => {
  assert.deepEqual(Object.keys(allocFingerprint(ALLOC_BASE)), ['node', 'method', 'requestsPerRun', 'maxSemiSpaceSizeMB']);
});
