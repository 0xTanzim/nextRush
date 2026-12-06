import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildScoreboard, rankEntries } from '../../report/scoreboard.js';

/** Minimal concurrency-result shape matching what bench-exec.js persists. */
function spread(rps) {
  return [rps * 0.99, rps, rps * 1.01];
}

function cell(rps, { stddev = 10, p50 = '1.00ms', p99 = '2.00ms', nonOk = 0, values = spread(rps) } = {}) {
  return {
    connections: 0,
    runs: values.map((value, index) => ({ errors: nonOk && index === 0 ? { nonOk } : {} })),
    validRuns: values.length,
    stats: { mean: rps, stddev, min: Math.min(...values), max: Math.max(...values), cv: 1, values },
    latency: { p50, p99 },
    invalid: false,
    allInvalid: false,
    summary: { rpsMean: rps, rpsStddev: stddev, rpsMin: rps, rpsMax: rps, cv: 1 },
  };
}

function scenario(id, name, cells) {
  return { scenario: name, scenarioId: id, concurrencyResults: cells };
}

/**
 * Fixture: 3 frameworks x 2 scenarios x 2 concurrency levels.
 * hello-world is like-for-like; middleware-stack is NOT (identicalOutput: false).
 */
function fixture() {
  return {
    runId: 'test-run',
    timestamp: '2026-01-01T00:00:00.000Z',
    profile: 'standard',
    publishable: true,
    tool: 'wrk',
    system: { platform: 'linux' },
    configuration: { duration: '30s', connections: [1, 64], runs: 3, threads: 4, scenarios: ['hello-world', 'middleware-stack'] },
    results: {
      'raw-node': {
        framework: 'Raw Node.js',
        frameworkId: 'raw-node',
        scenarios: {
          'hello-world': scenario('hello-world', 'Hello World', { 1: cell(1000), 64: cell(9000) }),
          'middleware-stack': scenario('middleware-stack', 'Middleware Stack', { 1: cell(500), 64: cell(4000) }),
        },
      },
      'nextrush-v4': {
        framework: 'NextRush v4',
        frameworkId: 'nextrush-v4',
        scenarios: {
          'hello-world': scenario('hello-world', 'Hello World', { 1: cell(1200), 64: cell(8000) }),
          'middleware-stack': scenario('middleware-stack', 'Middleware Stack', { 1: cell(400), 64: cell(5000) }),
        },
      },
      express: {
        framework: 'Express',
        frameworkId: 'express',
        scenarios: {
          'hello-world': scenario('hello-world', 'Hello World', { 1: cell(800), 64: cell(8500) }),
          'middleware-stack': scenario('middleware-stack', 'Middleware Stack', { 1: cell(300), 64: cell(2000) }),
        },
      },
      broken: { framework: 'Broken', frameworkId: 'broken', error: 'failed to start', scenarios: {} },
    },
  };
}

const entry = (fwId, values) => ({
  fwId,
  values,
  rps: values.reduce((a, b) => a + b, 0) / values.length,
});

test('rankEntries orders by RPS and gives separated entries distinct ranks', () => {
  const ranked = rankEntries([
    entry('a', [99, 100, 101]),
    entry('b', [299, 300, 301]),
    entry('c', [199, 200, 201]),
  ]);

  assert.deepEqual(
    ranked.map((r) => [r.fwId, r.rank, r.tiedWithNext]),
    [
      ['b', 1, false],
      ['c', 2, false],
      ['a', 3, false],
    ]
  );
  assert.ok(ranked.every((r) => !('points' in r)));
});

test('rankEntries shares a rank on an exact tie without skewing the next rank', () => {
  const ranked = rankEntries([
    entry('a', [199, 200, 201]),
    entry('b', [199, 200, 201]),
    entry('c', [99, 100, 101]),
  ]);

  assert.deepEqual(
    ranked.map((r) => [r.rank, r.tiedWithNext]),
    [
      [1, true],
      [1, false],
      [3, false],
    ]
  );
});

test('rankEntries ties two entries whose ratio interval crosses 1.0 and keeps a clear third apart', () => {
  const ranked = rankEntries([
    entry('a', [800, 1000, 1200]),
    entry('b', [850, 1010, 1170]),
    entry('c', [499, 500, 501]),
  ]);

  assert.deepEqual(
    ranked.map((r) => [r.fwId, r.rank, r.tiedWithNext]),
    [
      ['b', 1, true],
      ['a', 1, false],
      ['c', 3, false],
    ]
  );
});

test('rankEntries compares against the group leader, so a chain of near-ties cannot drag a clearly slower entry up', () => {
  const ranked = rankEntries([
    entry('a', [98, 100, 102]),
    entry('b', [100, 102, 104]),
    entry('c', [102, 104, 106]),
  ]);

  assert.deepEqual(
    ranked.map((r) => [r.fwId, r.rank]),
    [
      ['c', 1],
      ['b', 1],
      ['a', 3],
    ]
  );
});

test('rankEntries never separates entries it has fewer than two runs for', () => {
  const ranked = rankEntries([entry('a', [1000]), entry('b', [500])]);

  assert.deepEqual(
    ranked.map((r) => [r.fwId, r.rank, r.tiedWithNext]),
    [
      ['a', 1, true],
      ['b', 1, false],
    ]
  );
});

test('rankEntries gives the same ranks every time for the same data', () => {
  const entries = [entry('a', [800, 1000, 1200]), entry('b', [850, 1010, 1170])];
  assert.deepEqual(rankEntries(entries), rankEntries(entries));
});

test('rankEntries does not add or modify any property on its input objects', () => {
  const entries = [entry('a', [99, 100, 101]), entry('b', [299, 300, 301]), entry('c', [199, 200, 201])];
  const inputSnapshot = entries.map((e) => ({ ...e, values: [...e.values] }));

  rankEntries(entries);

  assert.deepEqual(entries, inputSnapshot);
});

test('buildScoreboard excludes errored frameworks and keeps their ids reportable', () => {
  const sb = buildScoreboard(fixture());

  assert.deepEqual(
    sb.frameworks.map((f) => f.id),
    ['raw-node', 'nextrush-v4', 'express']
  );
  assert.deepEqual(sb.failed, [{ id: 'broken', name: 'Broken', error: 'failed to start' }]);
  assert.equal(sb.baselineId, 'raw-node');
});

test('buildScoreboard ranks every scenario at every concurrency level', () => {
  const sb = buildScoreboard(fixture());

  assert.deepEqual(sb.connections, [1, 64]);
  assert.equal(sb.primaryConnection, 64);

  assert.deepEqual(
    sb.rankings['hello-world'][1].map((r) => r.fwId),
    ['nextrush-v4', 'raw-node', 'express']
  );
  assert.deepEqual(
    sb.rankings['hello-world'][64].map((r) => r.fwId),
    ['raw-node', 'express', 'nextrush-v4']
  );
  assert.deepEqual(
    sb.rankings['middleware-stack'][64].map((r) => r.fwId),
    ['nextrush-v4', 'raw-node', 'express']
  );
});

test('buildScoreboard reports a winner per scenario at the primary concurrency level', () => {
  const sb = buildScoreboard(fixture());

  assert.equal(sb.winners['hello-world'].fwId, 'raw-node');
  assert.equal(sb.winners['middleware-stack'].fwId, 'nextrush-v4');
  assert.equal(sb.winners['hello-world'].connection, 64);
});

test('buildScoreboard headline ratio counts only like-for-like scenarios', () => {
  const sb = buildScoreboard(fixture());
  const { likeForLike } = sb.overall;

  assert.deepEqual(
    likeForLike.rows.map((r) => [r.fwId, r.rank]),
    [
      ['raw-node', 1],
      ['express', 2],
      ['nextrush-v4', 3],
    ]
  );
  assert.deepEqual(sb.likeForLikeScenarioIds, ['hello-world']);
  assert.ok(!('maxPoints' in likeForLike));
  assert.ok(likeForLike.rows.every((r) => !('points' in r)));
});

test('buildScoreboard geomean ratio is relative to the runtime baseline, with a 95% interval', () => {
  const sb = buildScoreboard(fixture());
  const [baseline, express, nextrush] = sb.overall.likeForLike.rows;

  assert.deepEqual([baseline.ratio, baseline.lo, baseline.hi], [1, 1, 1]);
  assert.ok(Math.abs(express.ratio - 8500 / 9000) < 1e-6);
  assert.ok(Math.abs(nextrush.ratio - 8000 / 9000) < 1e-6);
  for (const row of [express, nextrush]) {
    assert.equal(row.resolved, true);
    assert.ok(row.lo < row.ratio && row.ratio < row.hi, `${row.fwId} ${row.lo} ${row.ratio} ${row.hi}`);
    assert.equal(row.cells, 1);
  }
  assert.ok(express.lo > nextrush.hi, 'intervals are disjoint, so the ranks are distinct');
});

test('buildScoreboard counts outright wins separately from shared leads', () => {
  const sb = buildScoreboard(fixture());
  const rows = new Map(sb.overall.likeForLike.rows.map((r) => [r.fwId, r]));

  assert.equal(rows.get('raw-node').wins, 1);
  assert.equal(rows.get('raw-node').sharedLeads, 0);
  assert.equal(rows.get('express').wins, 0);
});

test('buildScoreboard marks a cell tied with its baseline when the ratio interval crosses 1.0', () => {
  const report = fixture();
  report.results.express.scenarios['hello-world'].concurrencyResults[64] = cell(9000, {
    values: [8100, 9000, 9900],
  });
  report.results['raw-node'].scenarios['hello-world'].concurrencyResults[64] = cell(9000, {
    values: [8200, 9000, 9800],
  });

  const sb = buildScoreboard(report);
  const ratios = sb.ratios['hello-world'][64];

  assert.equal(ratios.express.tie, true);
  assert.equal(ratios['nextrush-v4'].tie, false);
  assert.equal(ratios['raw-node'].tie, true);
  assert.deepEqual(
    [ratios['raw-node'].ratio, ratios['raw-node'].lo, ratios['raw-node'].hi],
    [1, 1, 1]
  );
  assert.equal(ratios.express.baselineId, 'raw-node');
});

test('buildScoreboard uses each framework\'s own runtime baseline', () => {
  const report = fixture();
  const hello = (rps) => ({
    'hello-world': scenario('hello-world', 'Hello World', { 1: cell(rps), 64: cell(rps) }),
  });
  report.results['raw-bun'] = { framework: 'Raw Bun', frameworkId: 'raw-bun', scenarios: hello(50000) };
  report.results['nextrush-bun'] = {
    framework: 'NextRush (Bun)',
    frameworkId: 'nextrush-bun',
    scenarios: hello(45000),
  };

  const sb = buildScoreboard(report);

  assert.equal(sb.ratios['hello-world'][64]['nextrush-bun'].baselineId, 'raw-bun');
  assert.ok(Math.abs(sb.ratios['hello-world'][64]['nextrush-bun'].ratio - 0.9) < 1e-6);
  assert.equal(sb.ratios['hello-world'][64]['nextrush-v4'].baselineId, 'raw-node');
});

test('buildScoreboard reports no ratio for a framework whose runtime has no baseline in the run', () => {
  const report = fixture();
  delete report.results['raw-node'];

  const sb = buildScoreboard(report);

  assert.equal(sb.ratios['hello-world'][64]['nextrush-v4'].ratio, null);
  assert.equal(sb.ratios['hello-world'][64]['nextrush-v4'].baselineId, null);
  const row = sb.overall.likeForLike.rows.find((r) => r.fwId === 'nextrush-v4');
  assert.equal(row.ratio, null);
  assert.equal(row.rank, null);
  assert.equal(sb.overall.likeForLike.baselineMissing, true);
});

test('buildScoreboard cannot rank overall when the runs are too few to build an interval', () => {
  const report = fixture();
  for (const fw of Object.values(report.results)) {
    for (const sc of Object.values(fw.scenarios ?? {})) {
      for (const [conn, c] of Object.entries(sc.concurrencyResults)) {
        sc.concurrencyResults[conn] = cell(c.stats.mean, { values: [c.stats.mean] });
      }
    }
  }

  const sb = buildScoreboard(report);
  const rows = sb.overall.likeForLike.rows;

  assert.ok(rows.every((r) => r.rank === 1), 'one run each cannot separate anyone');
  assert.ok(rows.filter((r) => r.fwId !== 'raw-node').every((r) => r.resolved === false && r.lo === null));
});

test('buildScoreboard all-scenarios ratio includes the non-like-for-like scenarios', () => {
  const sb = buildScoreboard(fixture());
  const nextrush = sb.overall.all.rows.find((r) => r.fwId === 'nextrush-v4');

  assert.equal(nextrush.cells, 2);
  assert.equal(sb.overall.all.scenarioCount, 2);
});

test('buildScoreboard headline aggregates exclude c1 while ratioPerConnection still reports it', () => {
  const sb = buildScoreboard(fixture());

  assert.ok(!('pointsPerConnection' in sb));
  assert.deepEqual(
    sb.ratioPerConnection[1].rows.map((r) => r.fwId),
    ['nextrush-v4', 'raw-node', 'express']
  );
  assert.equal(sb.ratioPerConnection[1].rows.find((r) => r.fwId === 'raw-node').ratio, 1);
});

test('buildScoreboard computes overhead against the baseline framework', () => {
  const sb = buildScoreboard(fixture());
  const overhead = sb.overhead['hello-world'][64];

  assert.equal(overhead['raw-node'], 0);
  assert.equal(overhead['nextrush-v4'], Math.round((1 - 8000 / 9000) * 1000) / 10);
});

test('buildScoreboard passes through git provenance unchanged', () => {
  const report = fixture();
  report.git = { commit: 'abc1234', dirty: false };

  const sb = buildScoreboard(report);

  assert.deepEqual(sb.git, { commit: 'abc1234', dirty: false });
});

test('buildScoreboard defaults git provenance to null fields when the run predates capture', () => {
  const sb = buildScoreboard(fixture());

  assert.deepEqual(sb.git, { commit: null, dirty: null });
});

test('buildScoreboard honours an explicit rankAt connection', () => {
  const sb = buildScoreboard(fixture(), { rankAt: 1 });

  assert.equal(sb.primaryConnection, 1);
  assert.equal(sb.winners['hello-world'].fwId, 'nextrush-v4');
});

test('buildScoreboard tolerates a framework missing a scenario or level', () => {
  const report = fixture();
  delete report.results.express.scenarios['hello-world'].concurrencyResults[64];

  const sb = buildScoreboard(report);
  const ranked = sb.rankings['hello-world'][64];

  assert.deepEqual(ranked.map((r) => r.fwId), ['raw-node', 'nextrush-v4']);
  assert.equal(sb.cells.express['hello-world'][64], null);
});

test('buildScoreboard surfaces non-2xx counts and latency per cell', () => {
  const report = fixture();
  report.results.express.scenarios['hello-world'].concurrencyResults[1] = cell(800, {
    nonOk: 42,
    p50: '3.00ms',
    p99: '9.00ms',
  });

  const sb = buildScoreboard(report);
  const c = sb.cells.express['hello-world'][1];

  assert.equal(c.nonOk, 42);
  assert.equal(c.p50, '3.00ms');
  assert.equal(c.p99, '9.00ms');
});

function withoutAboveBaselineCells(report) {
  report.results['nextrush-v4'].scenarios['hello-world'].concurrencyResults[1] = cell(900);
  report.results['nextrush-v4'].scenarios['middleware-stack'].concurrencyResults[64] = cell(3000);
  return report;
}

test('FA6: a framework whose whole interval sits above its own raw baseline is listed as a suspect cell', () => {
  const report = withoutAboveBaselineCells(fixture());
  report.results['nextrush-v4'].scenarios['hello-world'].concurrencyResults[64] = cell(11000, {
    values: [10900, 11000, 11100],
  });
  report.results['raw-node'].scenarios['hello-world'].concurrencyResults[64] = cell(9000, {
    values: [8900, 9000, 9100],
  });

  const sb = buildScoreboard(report);

  assert.deepEqual(
    sb.aboveBaseline.map((c) => [c.fwId, c.scenarioId, c.connection, c.baselineId]),
    [['nextrush-v4', 'hello-world', 64, 'raw-node']]
  );
  assert.ok(sb.aboveBaseline[0].lo > 1);
});

test('FA6: no suspect cell when intervals cross the baseline or the framework is slower', () => {
  assert.deepEqual(buildScoreboard(withoutAboveBaselineCells(fixture())).aboveBaseline, []);
  assert.deepEqual(
    buildScoreboard(fixture()).aboveBaseline.map((c) => [c.fwId, c.scenarioId, c.connection]),
    [
      ['nextrush-v4', 'hello-world', 1],
      ['nextrush-v4', 'middleware-stack', 64],
    ],
    'the shared fixture has NextRush faster than raw in two cells, which is exactly what this check exists to surface'
  );
});
