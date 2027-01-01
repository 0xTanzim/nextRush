import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  WORKLOAD_BUDGETS,
  WORKLOAD_BUDGETS_VERSION,
  evaluateMandatoryCellCoverage,
  evaluateWorkloadBudget,
} from '../../gates/workload-budgets.js';

test('WORKLOAD_BUDGETS defines versioned primary, secondary, and guardrail metrics', () => {
  assert.equal(WORKLOAD_BUDGETS_VERSION, 1);
  assert.ok(WORKLOAD_BUDGETS['hello-world']);
  assert.ok(WORKLOAD_BUDGETS['realistic-api']);
  assert.equal(WORKLOAD_BUDGETS['realistic-api'].primaryMetric, 'p99Ms');
  assert.ok(WORKLOAD_BUDGETS['realistic-api'].guardrailMetrics.includes('rps'));
});

test('evaluateMandatoryCellCoverage returns INCONCLUSIVE when any mandatory cell is missing', () => {
  const incomplete = evaluateMandatoryCellCoverage(
    ['nextrush-node|hello-world|64'],
    ['nextrush-node|hello-world|64', 'nextrush-node|realistic-api|64']
  );
  assert.equal(incomplete.verdict, 'INCONCLUSIVE');
  assert.deepEqual(incomplete.missingCells, ['nextrush-node|realistic-api|64']);

  const complete = evaluateMandatoryCellCoverage(
    ['nextrush-node|hello-world|64', 'nextrush-node|realistic-api|64'],
    ['nextrush-node|hello-world|64', 'nextrush-node|realistic-api|64']
  );
  assert.equal(complete.verdict, 'COMPLETE');
  assert.deepEqual(complete.missingCells, []);
});

test('evaluateWorkloadBudget catches guardrail regression even when primary throughput improves', () => {
  const res = evaluateWorkloadBudget('hello-world', {
    baseline: { rps: 40000, p99Ms: 2.0, rssKb: 45000, errorRatePct: 0 },
    candidate: { rps: 43000, p99Ms: 3.1, rssKb: 46000, errorRatePct: 0 },
  });
  assert.equal(res.verdict, 'REJECT_REGRESSION');
  assert.ok(res.guardrailViolations.some((v) => v.metric === 'p99Ms'));
});
