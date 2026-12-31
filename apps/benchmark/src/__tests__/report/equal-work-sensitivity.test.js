import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getScenario } from '../../../catalog/scenarios.js';
import { generateMarkdownReport } from '../../../scripts/report-md.js';
import { buildScoreboard } from '../../report/scoreboard.js';
import { composedReport } from './report-fixtures.js';

function cell(rps) {
  return {
    runs: [{ errors: {} }],
    validRuns: 3,
    stats: { mean: rps, stddev: 10, min: rps, max: rps, cv: 1, values: [rps * 0.99, rps, rps * 1.01] },
    latency: { p50: '1.00ms', p99: '2.00ms' },
    invalid: false,
    summary: { rpsMean: rps, rpsStddev: 10, cv: 1 },
  };
}

function withQuery(report, rawNodeRps, nextrushRps) {
  for (const [id, rps] of [['raw-node', rawNodeRps], ['nextrush-node', nextrushRps]]) {
    report.results[id].scenarios['query-string'] = {
      scenario: 'Query Strings',
      scenarioId: 'query-string',
      concurrencyResults: { 1: cell(rps), 64: cell(rps) },
    };
  }
  report.configuration.scenarios.push('query-string');
  return report;
}

test('the scenarios whose parsers do unequal work are marked in the catalog', () => {
  assert.equal(getScenario('query-string').equalWork, false);
  assert.equal(getScenario('post-json').equalWork, false);
  assert.equal(getScenario('hello-world').equalWork, undefined);
});

test('the scoreboard scores an equal-work subset next to the like-for-like headline', () => {
  const scoreboard = buildScoreboard(withQuery(composedReport(), 5000, 12000));
  assert.deepEqual(scoreboard.likeForLikeScenarioIds, ['hello-world', 'query-string']);
  assert.deepEqual(scoreboard.equalWorkScenarioIds, ['hello-world']);
  assert.equal(scoreboard.overall.equalWork.scenarioCount, 1);
  assert.equal(scoreboard.overall.likeForLike.scenarioCount, 2);
});

test('removing the unequal-work scenario changes the ratio, so the sensitivity is a real measurement', () => {
  const scoreboard = buildScoreboard(withQuery(composedReport(), 5000, 12000));
  const ratioOf = (overall) => overall.rows.find((row) => row.fwId === 'nextrush-node').ratio;
  assert.ok(ratioOf(scoreboard.overall.likeForLike) > ratioOf(scoreboard.overall.equalWork));
});

test('the report prints the sensitivity table and says whether the ordering holds', () => {
  const md = generateMarkdownReport(withQuery(composedReport(), 5000, 12000));
  assert.match(md, /### Sensitivity — equal-work scenarios only/);
  assert.match(md, /query-string/);
  assert.match(md, /Excluded because their parsers do unequal work/);
});

test('the report states that the ordering changes when excluding unequal-work scenarios flips it', () => {
  const flips = generateMarkdownReport(withQuery(composedReport(), 1000, 90000));
  assert.match(flips, /Ordering \*\*changes\*\*/);
  const holds = generateMarkdownReport(composedReport());
  assert.doesNotMatch(holds, /Ordering \*\*changes\*\*/);
});

test('with no unequal-work scenario in the run, no sensitivity section is printed', () => {
  assert.doesNotMatch(generateMarkdownReport(composedReport()), /### Sensitivity/);
});
