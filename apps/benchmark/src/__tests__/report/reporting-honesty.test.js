import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { buildScoreboard, measurementPositions, unresolvedRanking } from '../../report/scoreboard.js';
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
  const frameworks = ['raw-node', 'nextrush-v4'];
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
        'large-post': {
          scenario: 'Large POST Body',
          scenarioId: 'large-post',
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
      scenarios: ['hello-world', 'large-post'],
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
  assert.deepEqual(likeForLike.unscoredScenarioIds, ['large-post']);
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

test('F-22: publishability rejects a ranking whose rotation cannot balance position', () => {
  const results = { a: { scenarios: {} }, b: { scenarios: {} }, c: { scenarios: {} } };
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 4, duration: '30s', positionControl: 'rotated' }),
    results
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /does not balance measurement position/);
});

test('F-22: a run whose runs divide evenly by framework count still passes', () => {
  const results = { a: { scenarios: {} }, b: { scenarios: {} }, c: { scenarios: {} } };
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 3, duration: '30s', positionControl: 'rotated' }),
    results
  );
  assert.equal(outcome.publishable, true, outcome.reason ?? '');
});

test('F-20: a busy host cannot back a publishable run', () => {
  const base = makePublishableConfig({ runs: 3, duration: '30s', positionControl: 'rotated' });
  const results = { a: { scenarios: {} }, b: { scenarios: {} }, c: { scenarios: {} } };

  const busy = derivePublishable({ ...base, hostLoadAvgAtStart: 3.5 }, results);
  assert.equal(busy.publishable, false);
  assert.match(busy.reason, /load average/);

  const idle = derivePublishable({ ...base, hostLoadAvgAtStart: 0.3 }, results);
  assert.equal(idle.publishable, true, idle.reason ?? '');
});

test('F-19: a starved sampler blocks publishability', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 4, duration: '30s', positionControl: 'rotated' }),
    {
      a: { scenarios: {}, sampleCoverage: { coveragePct: 3.2, starved: true } },
      b: { scenarios: {}, sampleCoverage: { coveragePct: 99, starved: false } },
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
    ['nextrush-v4-class', 'ENABLE_ELU_SAMPLE', /__elu-sample/i],
    ['hono-bun', 'maxRequestBodySize:', /body limit|maxRequestBodySize/i],
    ['elysia-bun', 'maxRequestBodySize:', /maxRequestBodySize/i],
    ['nextrush-bun', 'maxRequestBodySize:', /maxRequestBodySize/i],
  ];

  for (const [id, sourceNeedle, declarationPattern] of expectations) {
    const source = readFileSync(`${SERVERS_DIR}/${FRAMEWORKS[id].file}`, 'utf8');
    assert.ok(source.includes(sourceNeedle), `${id} server should still contain ${sourceNeedle}`);
    assert.ok(
      deviationsFor(id).some((d) => declarationPattern.test(d.setting)),
      `${id} deviation "${sourceNeedle}" is present in the server but not declared in config/deviations.js`
    );
  }
});
