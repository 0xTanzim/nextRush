import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { LINE_PALETTE } from '../../report/charts.js';
import { buildReadmeTables } from '../../report/readme-tables.js';
import { buildScoreboard, measurementPositions, unresolvedRanking } from '../../report/scoreboard.js';
import { headerSection, resourcesSection } from '../../report/sections-detail.js';
import { derivePublishable } from '../../gates/publishable.js';
import { makePublishableConfig } from '../gates/publishable-fixtures.js';
import { FRAMEWORK_DEVIATIONS, deviationsFor } from '../../../catalog/deviations.js';
import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { SERVERS_DIR } from '../../core/paths.js';

const cell = (mean, stddev = 0) => ({
  connections: 0,
  runs: [{ rps: mean, errors: {}, latency: { p50: '1ms', p99: '2ms' } }],
  validRuns: 1,
  stats: {
    mean,
    stddev,
    cv: mean ? (stddev / mean) * 100 : 0,
    values: [mean * 0.99, mean, mean * 1.01],
  },
  latency: { p50: '1ms', p99: '2ms' },
});

function reportWithCappedScenario() {
  const frameworks = ['raw-node', 'nextrush-node'];
  const results = {};
  frameworks.forEach((id, index) => {
    results[id] = {
      framework: id,
      scenarios: {
        'hello-world': {
          scenario: 'Hello World',
          scenarioId: 'hello-world',
          concurrencyResults: { 64: cell(30000 - index * 5000), 256: cell(29000 - index * 5000) },
        },
        'unicode-emoji': {
          scenario: 'Unicode & Emoji Route',
          scenarioId: 'unicode-emoji',
          concurrencyResults: { 1: cell(200 - index * 10) },
        },
      },
    };
  });

  return {
    runId: 'test',
    timestamp: new Date().toISOString(),
    profile: 'standard',
    publishable: true,
    tool: 'wrk',
    configuration: {
      runs: 2,
      connections: [1, 64, 256],
      scenarios: ['hello-world', 'unicode-emoji'],
      positionControl: 'rotated',
      positionLog: [
        { repeat: 0, order: frameworks },
        { repeat: 1, order: [...frameworks].reverse() },
      ],
    },
    results,
  };
}

test('F-21b: the score counts only cells that exist, not declared cardinality', () => {
  const scoreboard = buildScoreboard(reportWithCappedScenario());
  const { likeForLike } = scoreboard.overall;

  assert.equal(likeForLike.cellCount, 2);
  assert.equal(likeForLike.scenarioCount, 1);
  assert.equal(likeForLike.declaredScenarioCount, 2);
  assert.deepEqual(likeForLike.unscoredScenarioIds, ['unicode-emoji']);
});

test('F-21b: the winner of every ranked cell is credited with every counted cell', () => {
  const scoreboard = buildScoreboard(reportWithCappedScenario());
  const winner = scoreboard.overall.likeForLike.rows[0];
  assert.equal(winner.wins, scoreboard.overall.likeForLike.cellCount);
  assert.equal(winner.cells, scoreboard.overall.likeForLike.cellCount);
});

test('F-22: measurement position is reported and flagged unbalanced when runs are not a multiple', () => {
  const unbalanced = measurementPositions({
    configuration: {
      runs: 3,
      positionLog: [
        { repeat: 0, order: ['a', 'b', 'c', 'd', 'e', 'f'] },
        { repeat: 1, order: ['b', 'c', 'd', 'e', 'f', 'a'] },
        { repeat: 2, order: ['c', 'd', 'e', 'f', 'a', 'b'] },
      ],
    },
  });

  assert.equal(unbalanced.balanced, false);
  assert.equal(unbalanced.frameworkCount, 6);
  assert.equal(unbalanced.spread, 3);
  assert.equal(unbalanced.rows.find((r) => r.fwId === 'c').meanPosition, 1);
  assert.equal(unbalanced.rows.find((r) => r.fwId === 'f').meanPosition, 4);
});

test('F-22: position is balanced when runs is a multiple of the framework count', () => {
  const balanced = measurementPositions({
    configuration: {
      runs: 2,
      positionLog: [
        { repeat: 0, order: ['a', 'b'] },
        { repeat: 1, order: ['b', 'a'] },
      ],
    },
  });
  assert.equal(balanced.balanced, true);
  assert.equal(balanced.spread, 0);
});

test('F-22: publishability rejects rotated runs that do not balance across framework count', () => {
  const fws = ['a', 'b', 'c'];
  const mk = (v) => ({
    scenarios: {
      'hello-world': {
        concurrencyResults: {
          64: {
            stats: { mean: 10000 },
            validRuns: v,
            runs: Array.from({ length: v }, () => ({ rps: 10000, clientCpu: { busyPct: 30 }, errors: { timeout: 0 } })),
          },
        },
      },
    },
  });
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: fws.map((_, idx) => fws[(idx + repeat) % fws.length]),
  }));
  const results = { a: mk(8), b: mk(8), c: mk(8) };
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 8, duration: '30s', positionControl: 'rotated', frameworks: fws, positionLog }),
    results
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /not balanced|position/i);
});

test('F-22: a run whose runs divide evenly by framework count still passes', () => {
  const fws = ['a', 'b', 'c'];
  const mk = (v) => ({
    scenarios: {
      'hello-world': {
        concurrencyResults: {
          64: {
            stats: { mean: 10000 },
            validRuns: v,
            runs: Array.from({ length: v }, () => ({ rps: 10000, clientCpu: { busyPct: 30 }, errors: { timeout: 0 } })),
          },
        },
      },
    },
  });
  const positionLog = Array.from({ length: 9 }, (_, repeat) => ({
    repeat,
    order: fws.map((_, idx) => fws[(idx + repeat) % fws.length]),
  }));
  const results = { a: mk(9), b: mk(9), c: mk(9) };
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 9, duration: '30s', positionControl: 'rotated', frameworks: fws, positionLog }),
    results
  );
  assert.equal(outcome.publishable, true, outcome.reason ?? '');
});

test('F-20: a busy host cannot back a publishable run', () => {
  const fws = ['a', 'b', 'c'];
  const positionLog = Array.from({ length: 9 }, (_, repeat) => ({
    repeat,
    order: fws.map((_, idx) => fws[(idx + repeat) % fws.length]),
  }));
  const base = makePublishableConfig({ runs: 9, duration: '30s', positionControl: 'rotated', frameworks: fws, positionLog });
  const mk = (v) => ({
    scenarios: {
      'hello-world': {
        concurrencyResults: {
          64: {
            stats: { mean: 10000 },
            validRuns: v,
            runs: Array.from({ length: v }, () => ({ rps: 10000, clientCpu: { busyPct: 30 }, errors: { timeout: 0 } })),
          },
        },
      },
    },
  });
  const results = { a: mk(9), b: mk(9), c: mk(9) };

  const busy = derivePublishable({ ...base, hostLoadAvgAtStart: 3.5 }, results);
  assert.equal(busy.publishable, false);
  assert.match(busy.reason, /load average/);

  const idle = derivePublishable({ ...base, hostLoadAvgAtStart: 0.3 }, results);
  assert.equal(idle.publishable, true, idle.reason ?? '');
});

test('F-19: a starved sampler blocks publishability', () => {
  const fws = ['a', 'b'];
  const positionLog = Array.from({ length: 8 }, (_, repeat) => ({
    repeat,
    order: repeat % 2 === 0 ? ['a', 'b'] : ['b', 'a'],
  }));
  const mk = (v, sampleCoverage) => ({
    scenarios: {
      'hello-world': {
        concurrencyResults: {
          64: {
            stats: { mean: 10000 },
            validRuns: v,
            runs: Array.from({ length: v }, () => ({ rps: 10000, clientCpu: { busyPct: 30 }, errors: { timeout: 0 } })),
          },
        },
      },
    },
    sampleCoverage,
  });
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 8, duration: '30s', positionControl: 'rotated', frameworks: fws, positionLog }),
    {
      a: mk(8, { coveragePct: 3.2, starved: true }),
      b: mk(8, { coveragePct: 99, starved: false }),
    }
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /sampling was starved/);
});

test('F-20: adjacent orderings whose ratio interval crosses 1.0 are reported as unresolved', () => {
  const rankings = {
    'hello-world': {
      256: [
        { fwId: 'a', rps: 30000, tiedWithNext: true },
        { fwId: 'b', rps: 29900, tiedWithNext: false },
        { fwId: 'c', rps: 20000, tiedWithNext: false },
      ],
    },
  };
  const resolution = unresolvedRanking(rankings, ['hello-world'], [256]);
  assert.equal(resolution.count, 1);
  assert.equal(resolution.tiedFrameworkPairs[0].key, 'a ~ b');
});

test('F-23: every framework under test has a deviation declaration', () => {
  for (const id of Object.keys(FRAMEWORKS)) {
    assert.ok(Array.isArray(deviationsFor(id)), `${id} must resolve to a deviation list`);
  }
});

test('F-23: declared deviations carry a direction and a reason', () => {
  for (const [id, deviations] of Object.entries(FRAMEWORK_DEVIATIONS)) {
    for (const deviation of deviations) {
      assert.ok(deviation.setting, `${id}: setting is required`);
      assert.ok(deviation.from, `${id}: framework default is required`);
      assert.ok(deviation.to, `${id}: this suite's value is required`);
      assert.ok(
        ['favours', 'costs', 'neutral'].includes(deviation.direction),
        `${id}: direction must be favours|costs|neutral, got ${deviation.direction}`
      );
      assert.ok(deviation.why?.length > 20, `${id}: why must explain the fairness reason`);
    }
  }
});

test('F-23: known server-side deviations are actually declared', () => {
  const expectations = [
    ['express', "app.set('etag', false)", /etag/i],
    ['express', "app.disable('x-powered-by')", /x-powered-by/i],
    ['fastify', 'keepAliveTimeout:', /keepAliveTimeout/i],
    ['koa', 'app.silent', /silent/i],
    ['hono-bun', 'maxRequestBodySize:', /body limit|maxRequestBodySize/i],
    ['elysia-bun', 'maxRequestBodySize:', /maxRequestBodySize/i],
    ['nextrush-bun', 'maxRequestBodySize:', /maxRequestBodySize/i],
  ];

  for (const [id, sourceNeedle, declarationPattern] of expectations) {
    const source = readFileSync(`${SERVERS_DIR}/${FRAMEWORKS[id].file}`, 'utf8');
    assert.ok(source.includes(sourceNeedle), `${id} server should still contain ${sourceNeedle}`);
    assert.ok(
      deviationsFor(id).some((d) => declarationPattern.test(d.setting)),
      `${id} deviation "${sourceNeedle}" is present in the server but not declared in catalog/deviations.js`
    );
  }
});

test('report rendering preserves competitorTimeouts disclosure, Bun JSC --gc-pass cells, Bun footer, and 9+ chart colors', () => {
  assert.ok(LINE_PALETTE.length >= 9, 'LINE_PALETTE must cover all 9 Node frameworks');

  const bunReport = {
    runId: 'test-bun',
    timestamp: '2026-12-09T00:00:00Z',
    profile: 'modern',
    publishable: true,
    publishableReason: null,
    competitorTimeouts: { total: 5, frameworks: ['express(5)'] },
    tool: 'wrk',
    system: { cpuModel: 'Xeon', nodeVersion: 'v26.12.1', bunVersion: '1.4.5', toolVersion: '4.2.0' },
    configuration: { runs: 3, connections: [64, 256], scenarios: ['hello-world'], positionControl: 'rotated' },
    results: {
      'raw-bun': { framework: 'Raw Bun', scenarios: { 'hello-world': { concurrencyResults: { 64: { stats: { mean: 1000, values: [1000, 1000, 1000] }, runs: [{ errors: {} }] }, 256: { stats: { mean: 2000, values: [2000, 2000, 2000] }, runs: [{ errors: {} }] } } } } },
      'nextrush-bun': { framework: 'NextRush (Bun)', scenarios: { 'hello-world': { concurrencyResults: { 64: { stats: { mean: 950, values: [950, 950, 950] }, runs: [{ errors: {} }] }, 256: { stats: { mean: 1900, values: [1900, 1900, 1900] }, runs: [{ errors: {} }] } } } } },
    },
    gcSaturation: [{ frameworkId: 'nextrush-bun', framework: 'NextRush (Bun)', runtime: 'bun', count: 0, totalPauseMs: 0, rssPeak: '48.2 MB' }],
  };

  const sb = buildScoreboard(bunReport);
  assert.match(headerSection(sb).join('\n'), /Competitor saturation disclosure.*express\(5\)/);
  const resMd = resourcesSection(sb).join('\n');
  assert.match(resMd, /— \(JSC\)/);
  assert.match(resMd, /48\.2 MB/);
  const readmeMd = buildReadmeTables(sb);
  assert.match(readmeMd, /Bun 1\.4\.5/);
  assert.doesNotMatch(readmeMd, /Node v26\.12\.1/);
});
